import {
  DEFAULT_QUALITY_PRESET,
  getEncodingProfile,
  type QualityPreset,
  type RecordedTake,
  type ResolutionPreset,
} from '../types/studio';

export const RECORDER_MIME_PRIORITY = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
  'video/mp4;codecs=avc1.42E028,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,opus',
  'video/mp4;codecs=avc1.4D4028,opus',
  'video/mp4;codecs=avc1.42E028,opus',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

export function getMimeExtension(mimeType: string): 'mp4' | 'webm' {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

export function getSupportedMimeTypes(
  isTypeSupported?: (mimeType: string) => boolean,
): string[] {
  const check =
    isTypeSupported ??
    ((mime: string) =>
      typeof MediaRecorder !== 'undefined' &&
      typeof MediaRecorder.isTypeSupported === 'function' &&
      MediaRecorder.isTypeSupported(mime));

  return RECORDER_MIME_PRIORITY.filter((mime) => {
    try {
      return Boolean(check(mime));
    } catch {
      return false;
    }
  });
}

export function getPreferredOutputFormat(
  isTypeSupported?: (mimeType: string) => boolean,
): 'MP4' | 'WebM' {
  const supported = getSupportedMimeTypes(isTypeSupported);
  const first = supported[0];
  if (first && getMimeExtension(first) === 'mp4') {
    return 'MP4';
  }
  return 'WebM';
}

export function formatTakeFilename(
  extension: 'mp4' | 'webm',
  date = new Date(),
): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `framecut-${yyyy}${mm}${dd}-${hh}${min}.${extension}`;
}

export interface MediaRecorderFactoryOptions {
  isTypeSupported?: (mimeType: string) => boolean;
  MediaRecorderClass?: typeof MediaRecorder;
}

export interface CreatedMediaRecorder {
  recorder: MediaRecorder;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

interface ExtendedMediaRecorderOptions extends MediaRecorderOptions {
  audioBitrateMode?: 'constant' | 'variable';
}

export function createMediaRecorderWithFallback(
  stream: MediaStream,
  videoBitsPerSecond: number,
  audioBitsPerSecond = 128_000,
  options?: MediaRecorderFactoryOptions,
): CreatedMediaRecorder {
  const RecorderCtor =
    options?.MediaRecorderClass ??
    (typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined);

  if (!RecorderCtor) {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const supportedMimes = getSupportedMimeTypes(
    options?.isTypeSupported ??
      ((m) =>
        typeof RecorderCtor.isTypeSupported === 'function' &&
        RecorderCtor.isTypeSupported(m)),
  );

  for (const mimeType of supportedMimes) {
    try {
      const recorderOptions: ExtendedMediaRecorderOptions = {
        mimeType,
        videoBitsPerSecond,
        audioBitsPerSecond,
        audioBitrateMode: 'variable',
      };
      const recorder = new RecorderCtor(stream, recorderOptions);
      const resolvedMime = recorder.mimeType || mimeType;
      return {
        recorder,
        mimeType: resolvedMime,
        extension: getMimeExtension(resolvedMime),
      };
    } catch {
      // Browser reported isTypeSupported=true but failed during instantiation; try next fallback
    }
  }

  try {
    const recorder = new RecorderCtor(stream, {
      videoBitsPerSecond,
      audioBitsPerSecond,
    });
    const resolvedMime = recorder.mimeType || 'video/webm';
    return {
      recorder,
      mimeType: resolvedMime,
      extension: getMimeExtension(resolvedMime),
    };
  } catch {
    const recorder = new RecorderCtor(stream);
    const resolvedMime = recorder.mimeType || 'video/webm';
    return {
      recorder,
      mimeType: resolvedMime,
      extension: getMimeExtension(resolvedMime),
    };
  }
}

export interface StartRecordingOptions {
  canvas: HTMLCanvasElement;
  audioStream?: MediaStream | null;
  resolution: ResolutionPreset;
  quality?: QualityPreset;
  fps?: number;
  onBackgroundTick?: () => void;
}

const WORKER_TICK_SOURCE = `
let timerId = null;
self.onmessage = function(e) {
  const msg = e.data;
  if (msg && msg.type === 'start') {
    if (timerId !== null) clearInterval(timerId);
    const interval = typeof msg.intervalMs === 'number' ? msg.intervalMs : 33;
    timerId = setInterval(function() { self.postMessage('tick'); }, interval);
  } else if (msg && msg.type === 'stop') {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }
};
`;

/**
 * Manages browser-native MP4/WebM MediaRecorder capture, chunking, elapsed timing,
 * download export, and background-tab 30fps pumping via an inline Blob Web Worker.
 */
export class RecorderController {
  private recorder: MediaRecorder | null = null;
  private captureStream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private mimeType = 'video/webm';
  private extension: 'mp4' | 'webm' = 'webm';

  private canvasWidth = 1920;
  private canvasHeight = 1080;

  private recordingActive = false;
  private paused = false;
  private startMs = 0;
  private pauseStartMs = 0;
  private pausedAccumMs = 0;
  private stopPromise: Promise<RecordedTake> | null = null;

  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private fallbackIntervalId: number | null = null;
  private visibilityHandler: (() => void) | null = null;

  public get isRecording(): boolean {
    return this.recordingActive;
  }

  public get isPaused(): boolean {
    return this.paused;
  }

  public get activeMimeType(): string {
    return this.mimeType;
  }

  public getElapsedMs(): number {
    if (!this.recordingActive) return 0;
    const now = this.paused ? this.pauseStartMs : performance.now();
    return Math.max(0, now - this.startMs - this.pausedAccumMs);
  }

  public start(options: StartRecordingOptions): void {
    if (this.recordingActive) {
      throw new Error('Recording is already in progress.');
    }

    const {
      canvas,
      audioStream,
      resolution,
      quality = DEFAULT_QUALITY_PRESET,
      fps = 30,
      onBackgroundTick,
    } = options;
    const profile = getEncodingProfile(resolution, quality);

    this.canvasWidth = canvas.width || profile.width;
    this.canvasHeight = canvas.height || profile.height;

    const captureStream = canvas.captureStream(fps);
    this.captureStream = captureStream;

    const combinedTracks: MediaStreamTrack[] = [...captureStream.getVideoTracks()];
    if (audioStream) {
      combinedTracks.push(...audioStream.getAudioTracks());
    }
    const combinedStream = new MediaStream(combinedTracks);

    const created = createMediaRecorderWithFallback(
      combinedStream,
      profile.videoBitrate,
      profile.audioBitrate,
    );

    this.recorder = created.recorder;
    this.mimeType = created.mimeType;
    this.extension = created.extension;
    this.chunks = [];
    this.stopPromise = null;
    this.recordingActive = true;
    this.paused = false;
    this.startMs = performance.now();
    this.pauseStartMs = 0;
    this.pausedAccumMs = 0;

    this.recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.startBackgroundTicker(onBackgroundTick);
    this.recorder.start();
  }

  public pause(): void {
    if (!this.recorder || !this.recordingActive || this.paused) return;
    if (this.recorder.state === 'recording') {
      this.recorder.pause();
      this.paused = true;
      this.pauseStartMs = performance.now();
    }
  }

  public resume(): void {
    if (!this.recorder || !this.recordingActive || !this.paused) return;
    if (this.recorder.state === 'paused') {
      this.recorder.resume();
      this.pausedAccumMs += performance.now() - this.pauseStartMs;
      this.paused = false;
    }
  }

  public stop(): Promise<RecordedTake> {
    if (this.stopPromise) {
      return this.stopPromise;
    }

    if (!this.recorder || !this.recordingActive) {
      return Promise.reject(new Error('No active recording to stop.'));
    }

    const recorder = this.recorder;

    if (this.paused) {
      this.pausedAccumMs += performance.now() - this.pauseStartMs;
      this.paused = false;
    }

    const finalDurationMs = Math.max(
      100,
      Math.round(performance.now() - this.startMs - this.pausedAccumMs),
    );

    this.stopPromise = new Promise<RecordedTake>((resolve, reject) => {
      const finalize = () => {
        this.cleanupSessionResources();
        const blob = new Blob(this.chunks, { type: this.mimeType });
        const url = URL.createObjectURL(blob);
        this.chunks = [];
        this.recorder = null;
        this.recordingActive = false;
        this.stopPromise = null;

        resolve({
          blob,
          url,
          mimeType: this.mimeType,
          extension: this.extension,
          durationMs: finalDurationMs,
          sizeBytes: blob.size,
          width: this.canvasWidth,
          height: this.canvasHeight,
        });
      };

      recorder.onstop = finalize;
      recorder.onerror = () => {
        this.cleanupSessionResources();
        this.recordingActive = false;
        this.recorder = null;
        this.stopPromise = null;
        reject(new Error('MediaRecorder failed while finalizing recording.'));
      };

      if (recorder.state === 'inactive') {
        finalize();
      } else {
        recorder.stop();
      }
    });

    return this.stopPromise;
  }

  public downloadTake(take: RecordedTake, filename?: string): void {
    const link = document.createElement('a');
    link.href = take.url;
    link.download = filename ?? formatTakeFilename(take.extension);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  private startBackgroundTicker(onBackgroundTick?: () => void): void {
    this.stopBackgroundTicker();
    if (!onBackgroundTick) return;

    const tick = () => {
      if (
        typeof document !== 'undefined' &&
        document.hidden &&
        this.recordingActive &&
        !this.paused
      ) {
        onBackgroundTick();
      }
    };

    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([WORKER_TICK_SOURCE], {
          type: 'application/javascript',
        });
        const workerUrl = URL.createObjectURL(blob);
        const worker = new Worker(workerUrl);
        this.workerUrl = workerUrl;
        this.worker = worker;

        worker.onmessage = tick;

        const syncWorker = () => {
          if (!this.worker) return;
          if (typeof document !== 'undefined' && document.hidden && this.recordingActive) {
            this.worker.postMessage({ type: 'start', intervalMs: 33 });
          } else {
            this.worker.postMessage({ type: 'stop' });
          }
        };

        this.visibilityHandler = syncWorker;
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', syncWorker);
          syncWorker();
        }
        return;
      } catch {
        // Fallback to window timer if Worker creation is blocked by CSP
      }
    }

    this.fallbackIntervalId = window.setInterval(tick, 33);
  }

  private stopBackgroundTicker(): void {
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'stop' });
      } catch {
        // Ignore postMessage failure during shutdown
      }
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    if (this.fallbackIntervalId !== null) {
      window.clearInterval(this.fallbackIntervalId);
      this.fallbackIntervalId = null;
    }
  }

  private cleanupSessionResources(): void {
    this.stopBackgroundTicker();
    if (this.captureStream) {
      this.captureStream.getTracks().forEach((track) => track.stop());
      this.captureStream = null;
    }
  }

  public dispose(): void {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // Ignore stop errors on disposal
      }
    }
    this.cleanupSessionResources();
    this.recorder = null;
    this.chunks = [];
    this.recordingActive = false;
    this.paused = false;
  }
}
