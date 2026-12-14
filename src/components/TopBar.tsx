import {
  getEncodingProfile,
  type CaptureMode,
  type QualityPreset,
  type ResolutionPreset,
} from '../types/studio';

interface TopBarProps {
  captureMode: CaptureMode;
  onChangeMode: (mode: CaptureMode) => void;
  quality: QualityPreset;
  onChangeQuality: (quality: QualityPreset) => void;
  resolution: ResolutionPreset;
  onChangeResolution: (resolution: ResolutionPreset) => void;
  outputFormat: 'MP4' | 'WebM';
  isRecording: boolean;
  isPaused: boolean;
  isCountingDown: boolean;
  isReviewing: boolean;
  elapsedMs: number;
}

const MODE_OPTIONS: Array<{ value: CaptureMode; label: string }> = [
  { value: 'camera', label: 'Camera' },
  { value: 'screen', label: 'Screen' },
  { value: 'screen-cam', label: 'Screen + Cam' },
];

const QUALITY_OPTIONS: Array<{ value: QualityPreset; label: string }> = [
  { value: 'compact', label: 'Compact' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'studio', label: 'Studio' },
];

const RESOLUTION_OPTIONS: ResolutionPreset[] = ['1080p', '720p'];

function getQualityTooltip(
  label: string,
  resolution: ResolutionPreset,
  quality: QualityPreset,
): string {
  const profile = getEncodingProfile(resolution, quality);
  const mbPerMin = Math.round(
    ((profile.videoBitrate + profile.audioBitrate) * 60) / 8 / (1024 * 1024),
  );
  return `${label} (~${mbPerMin} MB/min)`;
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function TopBar({
  captureMode,
  onChangeMode,
  quality,
  onChangeQuality,
  resolution,
  onChangeResolution,
  outputFormat,
  isRecording,
  isPaused,
  isCountingDown,
  isReviewing,
  elapsedMs,
}: TopBarProps) {
  const controlsLocked = isRecording || isCountingDown || isReviewing;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <circle
              cx="12"
              cy="12"
              r="8.5"
              stroke="#FAFAFA"
              strokeWidth="1.75"
              strokeOpacity="0.9"
            />
            <path
              d="M12 3.5L14.8 9.2M20.5 12L14.8 14.8M12 20.5L9.2 14.8M3.5 12L9.2 9.2"
              stroke="#FAFAFA"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeOpacity="0.55"
            />
            <circle cx="12" cy="12" r="2.6" fill="#EF4444" />
          </svg>
        </span>
        <span className="brand-wordmark">FrameCut</span>
      </div>

      <div className="topbar-center">
        {isRecording ? (
          <div className="live-rec-capsule" role="status" aria-live="polite">
            <span className={`live-rec-dot${isPaused ? ' paused' : ''}`} aria-hidden="true" />
            <span className="live-rec-label">REC</span>
            <span className="live-rec-time tabular-nums">{formatElapsed(elapsedMs)}</span>
            {isPaused && <span className="live-paused-tag">PAUSED</span>}
          </div>
        ) : (
          <div className="mode-segmented" role="group" aria-label="Capture mode">
            {MODE_OPTIONS.map((option) => {
              const active = captureMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`mode-pill-btn${active ? ' active' : ''}`}
                  aria-pressed={active}
                  disabled={controlsLocked}
                  onClick={() => onChangeMode(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="topbar-right">
        <div className="res-toggle quality-toggle" role="group" aria-label="Recording quality">
          {QUALITY_OPTIONS.map((option) => {
            const active = quality === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`res-pill-btn${active ? ' active' : ''}`}
                aria-pressed={active}
                disabled={controlsLocked}
                title={getQualityTooltip(option.label, resolution, option.value)}
                onClick={() => onChangeQuality(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="res-toggle" role="group" aria-label="Recording resolution">
          {RESOLUTION_OPTIONS.map((preset) => {
            const active = resolution === preset;
            return (
              <button
                key={preset}
                type="button"
                className={`res-pill-btn tabular-nums${active ? ' active' : ''}`}
                aria-pressed={active}
                disabled={controlsLocked}
                onClick={() => onChangeResolution(preset)}
              >
                {preset}
              </button>
            );
          })}
        </div>
        <span className="format-pill tabular-nums" title={`Native ${outputFormat} container`}>
          {outputFormat}
        </span>
      </div>
    </header>
  );
}
