import { AlertCircle, Camera, CameraOff, Monitor, RefreshCw } from 'lucide-react';
import type {
  CaptureMode,
  PermissionStateStatus,
  PipCorner,
} from '../types/studio';

interface PermissionOverlayProps {
  captureMode: CaptureMode;
  pipCorner: PipCorner;
  cameraPermission: PermissionStateStatus;
  cameraEnabled: boolean;
  hasLiveCamera: boolean;
  cameraError: string | null;
  screenShared: boolean;
  screenError: string | null;
  onAllowCameraAndMic: () => void;
  onAllowCameraOnly: () => void;
  onEnableCamera: () => void;
  onSwitchToScreen: () => void;
  onRequestScreen: () => void;
}

export function PermissionOverlay({
  captureMode,
  pipCorner,
  cameraPermission,
  cameraEnabled,
  hasLiveCamera,
  cameraError,
  screenShared,
  screenError,
  onAllowCameraAndMic,
  onAllowCameraOnly,
  onEnableCamera,
  onSwitchToScreen,
  onRequestScreen,
}: PermissionOverlayProps) {
  // 1. Screen / Screen + Cam waiting on screen share
  if ((captureMode === 'screen' || captureMode === 'screen-cam') && !screenShared) {
    return (
      <div className="permission-overlay">
        <div className="permission-card">
          <div className="permission-icon-wrap" aria-hidden="true">
            <Monitor size={18} />
          </div>
          <h2 className="permission-title">Share your screen</h2>
          <p className="permission-desc">
            {screenError ?? 'Tip: Share a browser tab to include audio.'}
          </p>
          <div className="permission-actions">
            <button
              type="button"
              className="btn-primary-pill"
              onClick={onRequestScreen}
            >
              <Monitor size={15} />
              Share Screen or Window
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. Screen + Cam with live screen, non-blocking corner badge when camera isn't granted/ready
  if (captureMode === 'screen-cam' && screenShared && !hasLiveCamera) {
    if (cameraPermission === 'granted' && !cameraEnabled) {
      return null;
    }

    const badgeLabel =
      cameraPermission === 'no-device'
        ? 'No camera detected'
        : cameraPermission === 'denied'
          ? 'Camera access blocked'
          : cameraPermission === 'busy'
            ? 'Camera in use'
            : cameraPermission === 'checking'
              ? 'Connecting camera...'
              : 'Camera PiP inactive';

    const actionLabel =
      cameraPermission === 'prompt' || cameraPermission === 'checking'
        ? 'Allow Camera'
        : 'Retry';

    return (
      <div className={`pip-permission-badge corner-${pipCorner}`}>
        <span className="pip-permission-text">{badgeLabel}</span>
        {cameraPermission !== 'no-device' && (
          <button
            type="button"
            className="pip-permission-btn"
            onClick={onAllowCameraAndMic}
          >
            <Camera size={12} />
            {actionLabel}
          </button>
        )}
      </div>
    );
  }

  // 3. Camera mode when camera is off or waiting on permission/hardware
  if (captureMode === 'camera' && !hasLiveCamera) {
    if (cameraPermission === 'granted' && !cameraEnabled) {
      return (
        <div className="permission-overlay">
          <div className="permission-card">
            <div className="permission-icon-wrap" aria-hidden="true">
              <CameraOff size={18} />
            </div>
            <h2 className="permission-title">Camera is off</h2>
            <p className="permission-desc">
              Turn your camera back on to preview and record.
            </p>
            <div className="permission-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={onEnableCamera}
              >
                <Camera size={15} />
                Turn Camera On
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (cameraPermission === 'no-device') {
      return (
        <div className="permission-overlay">
          <div className="permission-card">
            <div className="permission-icon-wrap" aria-hidden="true">
              <CameraOff size={18} />
            </div>
            <h2 className="permission-title">No camera detected</h2>
            <p className="permission-desc">
              Connect a webcam or record your screen right away.
            </p>
            <div className="permission-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={onSwitchToScreen}
              >
                <Monitor size={15} />
                Switch to Screen
              </button>
              <button
                type="button"
                className="btn-ghost-link"
                onClick={onAllowCameraAndMic}
              >
                <RefreshCw size={13} />
                Try Again
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (cameraPermission === 'denied') {
      return (
        <div className="permission-overlay">
          <div className="permission-card">
            <div className="permission-icon-wrap" aria-hidden="true">
              <AlertCircle size={18} />
            </div>
            <h2 className="permission-title">Camera access blocked</h2>
            <p className="permission-desc">
              Unlock the camera icon in your browser&apos;s address bar, then try again.
            </p>
            <div className="permission-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={onAllowCameraAndMic}
              >
                <RefreshCw size={14} />
                Try Again
              </button>
              <button
                type="button"
                className="btn-ghost-link"
                onClick={onAllowCameraOnly}
              >
                Camera only
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (cameraPermission === 'busy') {
      return (
        <div className="permission-overlay">
          <div className="permission-card">
            <div className="permission-icon-wrap" aria-hidden="true">
              <AlertCircle size={18} />
            </div>
            <h2 className="permission-title">Camera is in use</h2>
            <p className="permission-desc">
              Camera is in use by another app. Close it and try again.
            </p>
            <div className="permission-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={onAllowCameraAndMic}
              >
                <RefreshCw size={14} />
                Try Again
              </button>
              <button
                type="button"
                className="btn-ghost-link"
                onClick={onSwitchToScreen}
              >
                Switch to Screen
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (cameraPermission === 'error') {
      return (
        <div className="permission-overlay">
          <div className="permission-card">
            <div className="permission-icon-wrap" aria-hidden="true">
              <AlertCircle size={18} />
            </div>
            <h2 className="permission-title">Camera unavailable</h2>
            <p className="permission-desc">
              {cameraError ?? 'Unable to connect to your camera right now.'}
            </p>
            <div className="permission-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={onAllowCameraAndMic}
              >
                <RefreshCw size={14} />
                Try Again
              </button>
              <button
                type="button"
                className="btn-ghost-link"
                onClick={onAllowCameraOnly}
              >
                Camera only
              </button>
            </div>
          </div>
        </div>
      );
    }

    // checking or prompt
    return (
      <div className="permission-overlay">
        <div className="permission-card">
          <div className="permission-icon-wrap" aria-hidden="true">
            <Camera size={18} />
          </div>
          <h2 className="permission-title">
            {cameraPermission === 'checking' ? 'Connecting camera' : 'Enable camera & mic'}
          </h2>
          <p className="permission-desc">
            Allow camera and microphone access to preview your live studio frame.
          </p>
          <div className="permission-actions">
            <button
              type="button"
              className="btn-primary-pill"
              onClick={onAllowCameraAndMic}
            >
              <Camera size={15} />
              Allow Camera &amp; Mic
            </button>
            <button
              type="button"
              className="btn-ghost-link"
              onClick={onAllowCameraOnly}
            >
              Camera only
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
