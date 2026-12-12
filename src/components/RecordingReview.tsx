import { Download, RotateCcw } from 'lucide-react';
import type { CaptureMode, RecordedTake } from '../types/studio';

interface RecordingReviewProps {
  take: RecordedTake;
  captureMode: CaptureMode;
  recordedWithMic: boolean;
  recordedWithSystemAudio: boolean;
  onDownload: (take: RecordedTake) => void;
  onNewRecording: () => void;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function RecordingReview({
  take,
  captureMode,
  recordedWithMic,
  recordedWithSystemAudio,
  onDownload,
  onNewRecording,
}: RecordingReviewProps) {
  const formatLabel = take.extension === 'mp4' ? 'MP4' : 'WebM';
  const resolutionLabel = `${take.height}p`;
  const missingSystemAudio =
    (captureMode === 'screen' || captureMode === 'screen-cam') &&
    !recordedWithSystemAudio;

  return (
    <>
      <div className="stage-viewport-slot">
        <div className="stage-viewport">
          <video
            className="review-video"
            src={take.url}
            controls
            autoPlay
            playsInline
          />
        </div>
      </div>

      <div className="dock-shell">
        <div className="floating-dock review-dock" role="region" aria-label="Recording playback actions">
          <div className="review-meta tabular-nums">
            <span>{formatDuration(take.durationMs)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {resolutionLabel} {formatLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatFileSize(take.sizeBytes)}</span>
          </div>

          {missingSystemAudio && (
            <span
              className="review-audio-pill"
              title="Browser screen picker did not include tab/system audio"
            >
              {recordedWithMic ? 'Mic audio' : 'No audio'}
            </span>
          )}

          <div className="review-actions">
            <button
              id="btn-download"
              type="button"
              className="btn-primary-pill"
              onClick={() => onDownload(take)}
            >
              <Download size={15} />
              Download {formatLabel}
            </button>

            <button
              id="btn-new-recording"
              type="button"
              className="btn-secondary-pill"
              onClick={onNewRecording}
            >
              <RotateCcw size={14} />
              New Recording
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
