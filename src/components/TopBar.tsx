import {
  Aperture,
  Camera,
  Columns2,
  Crop,
  Film,
  Monitor,
  PictureInPicture2,
  ScrollText,
  Settings,
  Video,
} from 'lucide-react';
import type { CaptureMode } from '../types/studio';

interface TopBarProps {
  captureMode: CaptureMode;
  onChangeMode: (mode: CaptureMode) => void;
  isLiveCamera: boolean;
  isScreenShared: boolean;
  onToggleCameraSource: () => void;
  onStartScreenShare: () => void;
  compareEnabled: boolean;
  onToggleCompare: () => void;
  teleprompterEnabled: boolean;
  onToggleTeleprompter: () => void;
  takesCount: number;
  onOpenTakes: () => void;
  onOpenSettings: () => void;
}

const MODES: Array<{ id: CaptureMode; label: string; icon: typeof Camera }> = [
  { id: 'camera', label: 'Studio Cam', icon: Camera },
  { id: 'screen-cutout', label: 'Screen + Cutout', icon: PictureInPicture2 },
  { id: 'screen', label: 'Full Screen', icon: Monitor },
  { id: 'cutout-crop', label: 'Cutout Crop', icon: Crop },
];

export function TopBar({
  captureMode,
  onChangeMode,
  isLiveCamera,
  isScreenShared,
  onToggleCameraSource,
  onStartScreenShare,
  compareEnabled,
  onToggleCompare,
  teleprompterEnabled,
  onToggleTeleprompter,
  takesCount,
  onOpenTakes,
  onOpenSettings,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <Aperture size={17} strokeWidth={2.2} />
        </div>
        <div>
          <h1 className="brand-title">FrameCut Studio</h1>
          <div className="brand-sub">Natural Blend Production Suite</div>
        </div>
      </div>

      <nav className="mode-switch" aria-label="Capture Modes">
        {MODES.map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              id={`mode-${m.id}`}
              type="button"
              className={`mode-btn ${captureMode === m.id ? 'active' : ''}`}
              onClick={() => onChangeMode(m.id)}
            >
              <Icon size={14} />
              <span>{m.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="topbar-actions">
        <button
          id="btn-toggle-camera"
          type="button"
          className={`chip-btn ${isLiveCamera ? 'live-cam' : ''}`}
          onClick={onToggleCameraSource}
          title={isLiveCamera ? 'Switch to Demo Presenter feed' : 'Connect live webcam'}
        >
          <Video size={14} />
          <span>{isLiveCamera ? 'Live Cam' : 'Demo Feed'}</span>
        </button>

        {(captureMode === 'screen' || captureMode === 'screen-cutout') && (
          <button
            id="btn-share-screen"
            type="button"
            className={`chip-btn ${isScreenShared ? 'live-cam' : ''}`}
            onClick={onStartScreenShare}
          >
            <Monitor size={14} />
            <span>{isScreenShared ? 'Live Screen' : 'Share Screen'}</span>
          </button>
        )}

        <button
          id="btn-split-compare"
          type="button"
          className={`chip-btn ${compareEnabled ? 'active' : ''}`}
          onClick={onToggleCompare}
          title="Compare Raw Camera vs Natural Blended Composite"
        >
          <Columns2 size={14} />
          <span>Compare</span>
        </button>

        <button
          id="btn-teleprompter"
          type="button"
          className={`chip-btn ${teleprompterEnabled ? 'active' : ''}`}
          onClick={onToggleTeleprompter}
          title="Toggle on-stage teleprompter (invisible in recording)"
        >
          <ScrollText size={14} />
          <span>Prompter</span>
        </button>

        <button
          id="btn-takes-library"
          type="button"
          className="chip-btn"
          onClick={onOpenTakes}
        >
          <Film size={14} />
          <span>Takes</span>
          {takesCount > 0 && <span className="count-badge">{takesCount}</span>}
        </button>

        <button
          id="btn-studio-settings"
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          title="AI Provider & Export Settings"
          aria-label="Studio Settings"
        >
          <Settings size={15} />
        </button>
      </div>
    </header>
  );
}
