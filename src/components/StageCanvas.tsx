import { GripVertical, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  AspectPreset,
  CaptureMode,
  CropRect,
  PresenterLayout,
  TeleprompterSettings,
} from '../types/studio';
import { clampCropRect, formatTimecode } from '../utils/framing';

interface StageCanvasProps {
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  captureMode: CaptureMode;
  aspectPreset: AspectPreset;
  cropRect: CropRect;
  onChangeCrop: (next: CropRect) => void;
  presenterLayout: PresenterLayout;
  onChangePresenterLayout: (patch: Partial<PresenterLayout>) => void;
  compareSplit: number | null;
  onChangeCompareSplit: (split: number) => void;
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  countdownValue: number | null;
  outputDims: { width: number; height: number };
  fps: number;
  segmentationEngineLabel: string;
  teleprompter: TeleprompterSettings;
  onUpdateTeleprompter: (patch: Partial<TeleprompterSettings>) => void;
}

type DragAction =
  | { kind: 'crop-move'; startX: number; startY: number; orig: CropRect }
  | { kind: 'crop-resize'; corner: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; orig: CropRect }
  | { kind: 'presenter-move'; startX: number; startY: number; origX: number; origY: number }
  | { kind: 'presenter-scale'; startY: number; origScale: number }
  | { kind: 'compare' };

export function StageCanvas({
  previewCanvasRef,
  captureMode,
  aspectPreset,
  cropRect,
  onChangeCrop,
  presenterLayout,
  onChangePresenterLayout,
  compareSplit,
  onChangeCompareSplit,
  isRecording,
  isPaused,
  elapsedSec,
  countdownValue,
  outputDims,
  fps,
  segmentationEngineLabel,
  teleprompter,
  onUpdateTeleprompter,
}: StageCanvasProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const prompterScrollRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragAction | null>(null);

  const showCropBox =
    captureMode === 'cutout-crop' ||
    aspectPreset !== '16:9';

  const showPresenterDrag = captureMode === 'screen-cutout';

  // Auto-scroll teleprompter smoothly when playing
  useEffect(() => {
    if (!teleprompter.enabled || !teleprompter.playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      if (prompterScrollRef.current) {
        prompterScrollRef.current.scrollTop += teleprompter.speed * dt;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [teleprompter.enabled, teleprompter.playing, teleprompter.speed]);

  // Unified pointer drag handling for Crop Box, Presenter Cutout, and Compare Wiper
  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      const bounds = frame.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;

      if (drag.kind === 'compare') {
        const nx = (e.clientX - bounds.left) / bounds.width;
        onChangeCompareSplit(Math.max(0.04, Math.min(0.96, nx)));
        return;
      }

      if (drag.kind === 'presenter-move') {
        const dx = (e.clientX - drag.startX) / bounds.width;
        const dy = (e.clientY - drag.startY) / bounds.height;
        onChangePresenterLayout({
          x: Math.max(0.08, Math.min(0.92, drag.origX + dx)),
          y: Math.max(0.1, Math.min(0.92, drag.origY + dy)),
        });
        return;
      }

      if (drag.kind === 'presenter-scale') {
        const dy = (e.clientY - drag.startY) / bounds.height;
        onChangePresenterLayout({
          scale: Math.max(0.2, Math.min(0.72, drag.origScale + dy * 1.4)),
        });
        return;
      }

      if (drag.kind === 'crop-move') {
        const dx = (e.clientX - drag.startX) / bounds.width;
        const dy = (e.clientY - drag.startY) / bounds.height;
        onChangeCrop(
          clampCropRect({
            ...drag.orig,
            x: drag.orig.x + dx,
            y: drag.orig.y + dy,
          }),
        );
        return;
      }

      if (drag.kind === 'crop-resize') {
        const dx = (e.clientX - drag.startX) / bounds.width;
        const dy = (e.clientY - drag.startY) / bounds.height;
        const o = drag.orig;
        let { x, y, w, h } = o;

        if (drag.corner === 'se') {
          w = o.w + dx;
          h = o.h + dy;
        } else if (drag.corner === 'sw') {
          x = o.x + dx;
          w = o.w - dx;
          h = o.h + dy;
        } else if (drag.corner === 'ne') {
          w = o.w + dx;
          y = o.y + dy;
          h = o.h - dy;
        } else if (drag.corner === 'nw') {
          x = o.x + dx;
          w = o.w - dx;
          y = o.y + dy;
          h = o.h - dy;
        }
        onChangeCrop(clampCropRect({ x, y, w, h }, 0.18));
      }
    };

    const handleUp = () => setDrag(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [drag, onChangeCompareSplit, onChangeCrop, onChangePresenterLayout]);

  // Presenter drag overlay box math (matches compositor box geometry)
  const presBoxH = presenterLayout.scale;
  const presBoxW =
    presenterLayout.shape === 'circle'
      ? presBoxH * (9 / 16)
      : presBoxH;

  return (
    <div className="stage-viewport">
      {/* Dedicated Monitor Telemetry Bar (never overlaps video content) */}
      <div className="stage-hud-bar">
        <div className="hud-group">
          {isRecording ? (
            <span className={`hud-tag ${isPaused ? 'paused' : 'rec'}`}>
              {!isPaused && <span className="rec-dot" />}
              {isPaused ? 'PAUSED' : 'REC'} · {formatTimecode(elapsedSec, fps)}
            </span>
          ) : (
            <span className="hud-tag">STANDBY · {formatTimecode(0, fps)}</span>
          )}
          <span className="hud-tag">
            {outputDims.width}×{outputDims.height} · {fps}fps
          </span>
        </div>

        <div className="hud-group">
          <span className="hud-tag">{segmentationEngineLabel}</span>
        </div>
      </div>

      <div className="stage-canvas-frame" ref={frameRef}>
        <canvas
          ref={previewCanvasRef}
          id="studio-preview-canvas"
          className="stage-canvas"
        />

        {/* Interactive Cutout Crop Box */}
        {showCropBox && (
          <div
            className="crop-box"
            style={{
              left: `${cropRect.x * 100}%`,
              top: `${cropRect.y * 100}%`,
              width: `${cropRect.w * 100}%`,
              height: `${cropRect.h * 100}%`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              setDrag({
                kind: 'crop-move',
                startX: e.clientX,
                startY: e.clientY,
                orig: cropRect,
              });
            }}
          >
            <div className="crop-guides" />
            <div className="crop-label">
              CUTOUT {aspectPreset.toUpperCase()} · {outputDims.width}×{outputDims.height}
            </div>
            {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
              <div
                key={corner}
                className={`crop-handle ${corner}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDrag({
                    kind: 'crop-resize',
                    corner,
                    startX: e.clientX,
                    startY: e.clientY,
                    orig: cropRect,
                  });
                }}
              />
            ))}
          </div>
        )}

        {/* Interactive Draggable/Resizable Cutout Presenter Overlay (Screen + Cutout Mode) */}
        {showPresenterDrag && (
          <div
            className="presenter-drag-box"
            style={{
              left: `${(presenterLayout.x - presBoxW * 0.5) * 100}%`,
              top: `${(presenterLayout.y - presBoxH * 0.5) * 100}%`,
              width: `${presBoxW * 100}%`,
              height: `${presBoxH * 100}%`,
              borderRadius:
                presenterLayout.shape === 'circle' ? '999px' : '12px',
            }}
            title="Drag to reposition cutout presenter"
            onPointerDown={(e) => {
              e.stopPropagation();
              setDrag({
                kind: 'presenter-move',
                startX: e.clientX,
                startY: e.clientY,
                origX: presenterLayout.x,
                origY: presenterLayout.y,
              });
            }}
          >
            <div
              className="presenter-resize-handle"
              title="Drag to resize presenter"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({
                  kind: 'presenter-scale',
                  startY: e.clientY,
                  origScale: presenterLayout.scale,
                });
              }}
            />
          </div>
        )}

        {/* Interactive Before / After Blend Comparison Wiper */}
        {compareSplit !== null && (
          <>
            <div
              className="compare-divider"
              style={{ left: `${compareSplit * 100}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({ kind: 'compare' });
              }}
            >
              <div className="compare-knob" title="Drag to compare Raw vs Blended">
                <GripVertical size={15} />
              </div>
            </div>
            <div className="compare-pill-left">Raw Camera</div>
            <div className="compare-pill-right">Natural Blend</div>
          </>
        )}

        {/* Translucent Teleprompter Overlay (never burned into the recorded canvas) */}
        {teleprompter.enabled && (
          <div
            className="teleprompter-overlay"
            style={{ backgroundColor: `rgba(12, 14, 18, ${teleprompter.opacity})` }}
          >
            <div className="teleprompter-bar">
              <span>TELEPROMPTER (HIDDEN FROM RECORDING)</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTeleprompter({ playing: !teleprompter.playing })
                  }
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#e5a93c' }}
                >
                  {teleprompter.playing ? <Pause size={12} /> : <Play size={12} />}
                  {teleprompter.playing ? 'Pause' : 'Scroll'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (prompterScrollRef.current) {
                      prompterScrollRef.current.scrollTop = 0;
                    }
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  title="Reset script to top"
                >
                  <RotateCcw size={12} />
                </button>
              </div>
            </div>
            <div
              ref={prompterScrollRef}
              className="teleprompter-scroll"
              style={{ fontSize: `${teleprompter.fontSize}px` }}
            >
              {teleprompter.script}
            </div>
          </div>
        )}

        {/* Countdown Overlay */}
        {countdownValue !== null && (
          <div className="countdown-overlay">
            <div className="countdown-num">{countdownValue}</div>
          </div>
        )}
      </div>
    </div>
  );
}
