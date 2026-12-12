import type { RefObject } from 'react';
import { Move } from 'lucide-react';
import { computePipBounds } from '../engine/WebGLCompositor';
import type {
  CaptureMode,
  PermissionStateStatus,
  PipCorner,
  RecordedTake,
} from '../types/studio';
import { PermissionOverlay } from './PermissionOverlay';
import { RecordingReview } from './RecordingReview';

interface StageCanvasProps {
  previewCanvasRef: RefObject<HTMLCanvasElement | null>;
  captureMode: CaptureMode;
  pipCorner: PipCorner;
  mirrorPreview: boolean;
  cameraPermission: PermissionStateStatus;
  cameraEnabled: boolean;
  hasLiveCamera: boolean;
  cameraError: string | null;
  screenShared: boolean;
  screenError: string | null;
  countdown: number | null;
  reviewTake: RecordedTake | null;
  recordedWithMic: boolean;
  recordedWithSystemAudio: boolean;
  onCyclePipCorner: () => void;
  onAllowCameraAndMic: () => void;
  onAllowCameraOnly: () => void;
  onEnableCamera: () => void;
  onSwitchToScreen: () => void;
  onRequestScreen: () => void;
  onDownloadTake: (take: RecordedTake) => void;
  onNewRecording: () => void;
}

export function StageCanvas({
  previewCanvasRef,
  captureMode,
  pipCorner,
  mirrorPreview,
  cameraPermission,
  cameraEnabled,
  hasLiveCamera,
  cameraError,
  screenShared,
  screenError,
  countdown,
  reviewTake,
  recordedWithMic,
  recordedWithSystemAudio,
  onCyclePipCorner,
  onAllowCameraAndMic,
  onAllowCameraOnly,
  onEnableCamera,
  onSwitchToScreen,
  onRequestScreen,
  onDownloadTake,
  onNewRecording,
}: StageCanvasProps) {
  const shouldMirrorPreview =
    captureMode === 'camera' && mirrorPreview && !reviewTake;

  const showPipHitbox =
    captureMode === 'screen-cam' &&
    screenShared &&
    hasLiveCamera &&
    cameraEnabled &&
    countdown === null &&
    !reviewTake;

  const pipBounds = computePipBounds(pipCorner, 1920, 1080);

  return (
    <div className="stage-area">
      <div
        className="stage-viewport-slot"
        style={reviewTake ? { display: 'none' } : undefined}
      >
        <div
          className="stage-viewport"
          data-mode={captureMode}
          data-pip={pipCorner}
        >
          <canvas
            ref={previewCanvasRef}
            className={`stage-canvas${shouldMirrorPreview ? ' is-mirrored' : ''}`}
          />

          {showPipHitbox && (
            <button
              type="button"
              className="pip-corner-hit"
              style={{
                left: `${pipBounds.normX * 100}%`,
                top: `${pipBounds.normY * 100}%`,
                width: `${pipBounds.normWidth * 100}%`,
                height: `${pipBounds.normHeight * 100}%`,
              }}
              onClick={onCyclePipCorner}
              aria-label="Move camera corner"
              title="Click to move camera corner"
            >
              <span className="pip-corner-pill">
                <Move size={11} />
                Move corner
              </span>
            </button>
          )}

          {countdown !== null && (
            <div className="countdown-overlay" role="status" aria-live="assertive">
              <div className="countdown-badge">
                <span className="countdown-num tabular-nums">{countdown}</span>
              </div>
              <span className="countdown-hint">Press Esc to cancel</span>
            </div>
          )}

          {!reviewTake && (
            <PermissionOverlay
              captureMode={captureMode}
              pipCorner={pipCorner}
              cameraPermission={cameraPermission}
              cameraEnabled={cameraEnabled}
              hasLiveCamera={hasLiveCamera}
              cameraError={cameraError}
              screenShared={screenShared}
              screenError={screenError}
              onAllowCameraAndMic={onAllowCameraAndMic}
              onAllowCameraOnly={onAllowCameraOnly}
              onEnableCamera={onEnableCamera}
              onSwitchToScreen={onSwitchToScreen}
              onRequestScreen={onRequestScreen}
            />
          )}
        </div>
      </div>

      {reviewTake && (
        <RecordingReview
          take={reviewTake}
          captureMode={captureMode}
          recordedWithMic={recordedWithMic}
          recordedWithSystemAudio={recordedWithSystemAudio}
          onDownload={onDownloadTake}
          onNewRecording={onNewRecording}
        />
      )}
    </div>
  );
}
