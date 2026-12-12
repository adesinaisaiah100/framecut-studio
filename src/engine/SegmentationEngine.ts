import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export interface MaskResult {
  data: Uint8Array;
  width: number;
  height: number;
  engine: 'mediapipe-gpu' | 'mediapipe-cpu' | 'fallback';
}

export interface PolarityCalibration {
  calibrated: boolean;
  personMaskIndex: number;
  invertMask: boolean;
}

export function determineMaskPolarity(
  labels: string[],
  maskCount: number,
  floats?: Float32Array,
  width = 0,
  height = 0,
): PolarityCalibration {
  if (labels.length > 0) {
    const personIdx = labels.findIndex((l) => /person|selfie|foreground|human/i.test(l));
    const bgIdx = labels.findIndex((l) => /background|bg/i.test(l));

    if (personIdx >= 0 && personIdx < maskCount) {
      return { calibrated: true, personMaskIndex: personIdx, invertMask: false };
    }
    if (personIdx < 0 && bgIdx >= 0 && bgIdx < maskCount && maskCount === 1) {
      return { calibrated: true, personMaskIndex: bgIdx, invertMask: true };
    }
    if (personIdx < 0 && bgIdx >= 0 && maskCount === 2) {
      return { calibrated: true, personMaskIndex: bgIdx === 0 ? 1 : 0, invertMask: false };
    }
  }

  if (!floats || floats.length === 0 || width <= 0 || height <= 0) {
    return { calibrated: false, personMaskIndex: 0, invertMask: false };
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < floats.length; i++) {
    const val = floats[i];
    if (val < min) min = val;
    if (val > max) max = val;
  }

  // Never latch invertMask on a flat, black, or unready initial frame
  if (max - min <= 0.20) {
    return { calibrated: false, personMaskIndex: 0, invertMask: false };
  }

  const topLeft = floats[Math.floor(height * 0.06) * width + Math.floor(width * 0.06)] ?? 0;
  const topRight = floats[Math.floor(height * 0.06) * width + Math.floor(width * 0.94)] ?? 0;
  const center = floats[Math.floor(height * 0.6) * width + Math.floor(width * 0.5)] ?? 0;
  const cornerAvg = (topLeft + topRight) * 0.5;

  return {
    calibrated: true,
    personMaskIndex: 0,
    invertMask: cornerAvg > center + 0.15,
  };
}

function isSourceReady(source: HTMLVideoElement | HTMLCanvasElement): boolean {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return source.readyState >= 2 && source.videoWidth > 0 && source.videoHeight > 0;
  }
  return source.width > 0 && source.height > 0;
}

/**
 * Real-time person segmentation engine powered by MediaPipe Tasks Vision
 * running locally from /mediapipe/wasm and /models/selfie_segmenter_landscape.tflite.
 * Automatically falls back to CPU delegate or a lightweight portrait matte
 * if WebGL/WASM is unavailable.
 */
export class SegmentationEngine {
  private segmenter: ImageSegmenter | null = null;
  private engineMode: MaskResult['engine'] = 'fallback';
  private initPromise: Promise<void> | null = null;

  private calibrated = false;
  private invertMask: boolean | null = null;
  private personMaskIndex = 0;
  private lastTimestampMs = 0;
  private maxSegmenterTimestampMs = 0;

  // Reusable buffers to avoid GC pressure at 30–60fps
  private outBuffer: Uint8Array = new Uint8Array(256 * 144);
  private fallbackCanvas: HTMLCanvasElement | null = null;
  private fallbackCtx: CanvasRenderingContext2D | null = null;

  public get mode(): MaskResult['engine'] {
    return this.engineMode;
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const rawBase = import.meta.env.BASE_URL || '/';
        const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
        const wasmRoot = `${base}mediapipe/wasm`;
        const modelPath = `${base}models/selfie_segmenter_landscape.tflite`;

        const vision = await FilesetResolver.forVisionTasks(wasmRoot);

        // Try GPU delegate first for real-time performance
        try {
          this.segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
          this.engineMode = 'mediapipe-gpu';
        } catch {
          // Graceful CPU fallback (e.g. headless browser or software WebGL)
          this.segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
          this.engineMode = 'mediapipe-cpu';
        }

        this.reset();
      } catch (err) {
        console.warn('[SegmentationEngine] Falling back to heuristic matte:', err);
        this.segmenter = null;
        this.engineMode = 'fallback';
      }
    })();

    return this.initPromise;
  }

  /**
   * Clears calibration and timestamp tracking when switching cameras or restarting streams.
   */
  public reset(): void {
    this.calibrated = false;
    this.invertMask = null;
    this.personMaskIndex = 0;
    this.lastTimestampMs = 0;
  }

  public segment(
    source: HTMLVideoElement | HTMLCanvasElement,
    timestampMs: number,
  ): MaskResult | null {
    if (!isSourceReady(source)) {
      return null;
    }

    // Strictly monotonic timestamp required by MediaPipe VIDEO mode
    const candidateTs = Math.max(this.lastTimestampMs + 1, Math.floor(timestampMs));
    this.lastTimestampMs = candidateTs;
    const safeTs = Math.max(this.maxSegmenterTimestampMs + 1, candidateTs);
    this.maxSegmenterTimestampMs = safeTs;

    if (this.segmenter) {
      try {
        const result = this.segmenter.segmentForVideo(source, safeTs);
        const masks = result.confidenceMasks;
        if (masks && masks.length > 0) {
          const labels = this.segmenter.getLabels?.() ?? [];
          if (!this.calibrated) {
            const labelCheck = determineMaskPolarity(labels, masks.length);
            if (labelCheck.calibrated) {
              this.personMaskIndex = labelCheck.personMaskIndex;
              this.invertMask = labelCheck.invertMask;
              this.calibrated = true;
            }
          }

          const idx = Math.min(this.personMaskIndex, masks.length - 1);
          const mask = masks[idx];
          const w = mask.width;
          const h = mask.height;
          const floats = mask.getAsFloat32Array();
          const len = w * h;

          if (this.outBuffer.length !== len) {
            this.outBuffer = new Uint8Array(len);
          }

          // Variance-guarded heuristic calibration only when model labels do not clarify polarity
          if (!this.calibrated && len > 0) {
            const heuristicCheck = determineMaskPolarity(labels, masks.length, floats, w, h);
            if (heuristicCheck.calibrated) {
              this.personMaskIndex = heuristicCheck.personMaskIndex;
              this.invertMask = heuristicCheck.invertMask;
              this.calibrated = true;
            }
          }

          const invert = Boolean(this.invertMask);
          for (let i = 0; i < len; i++) {
            const v = invert ? 1 - floats[i] : floats[i];
            this.outBuffer[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
          }

          result.close();
          return {
            data: this.outBuffer,
            width: w,
            height: h,
            engine: this.engineMode,
          };
        }
        result.close();
      } catch (err) {
        console.warn('[SegmentationEngine] MediaPipe frame error, switching fallback:', err);
      }
    }

    return this.segmentFallback(source);
  }

  /**
   * Lightweight edge-aware background-difference / portrait matte fallback
   * used only if MediaPipe WASM cannot initialize in the host browser.
   */
  private segmentFallback(source: HTMLVideoElement | HTMLCanvasElement): MaskResult {
    const w = 160;
    const h = 90;
    if (!this.fallbackCanvas) {
      this.fallbackCanvas = document.createElement('canvas');
      this.fallbackCanvas.width = w;
      this.fallbackCanvas.height = h;
      this.fallbackCtx = this.fallbackCanvas.getContext('2d', {
        willReadFrequently: true,
      });
    }
    const ctx = this.fallbackCtx;
    if (!ctx) {
      if (this.outBuffer.length !== w * h) {
        this.outBuffer = new Uint8Array(w * h);
      }
      this.outBuffer.fill(255);
      return { data: this.outBuffer, width: w, height: h, engine: 'fallback' };
    }

    ctx.drawImage(source, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h).data;

    const samplePixel = (px: number, py: number) => {
      const idx = (py * w + px) * 4;
      return [img[idx], img[idx + 1], img[idx + 2]];
    };
    const c1 = samplePixel(6, 6);
    const c2 = samplePixel(w - 7, 6);
    const bgR = (c1[0] + c2[0]) * 0.5;
    const bgG = (c1[1] + c2[1]) * 0.5;
    const bgB = (c1[2] + c2[2]) * 0.5;

    if (this.outBuffer.length !== w * h) {
      this.outBuffer = new Uint8Array(w * h);
    }

    for (let y = 0; y < h; y++) {
      const ny = y / h;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const idx = (y * w + x) * 4;
        const dr = img[idx] - bgR;
        const dg = img[idx + 1] - bgG;
        const db = img[idx + 2] - bgB;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db) / 255;

        const dx = (nx - 0.5) / 0.34;
        const dy = (ny - 0.62) / 0.52;
        const prior = Math.max(0, 1 - (dx * dx + dy * dy));
        const score = Math.min(1, Math.max(0, (dist * 2.4 + prior * 0.7 - 0.42) * 2.8));
        this.outBuffer[y * w + x] = Math.round(score * 255);
      }
    }

    return { data: this.outBuffer, width: w, height: h, engine: 'fallback' };
  }

  public dispose(): void {
    this.segmenter?.close();
    this.segmenter = null;
    this.initPromise = null;
    this.maxSegmenterTimestampMs = 0;
    this.reset();
  }
}
