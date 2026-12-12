import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  Check,
  ChevronDown,
  LayoutGrid,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Sparkles,
  Video,
  VideoOff,
} from 'lucide-react';
import type {
  AudioCaptureStatus,
  BackgroundMode,
  CaptureMode,
  MediaDeviceSummary,
  PipCorner,
} from '../types/studio';

export type DockOpenMenu = 'none' | 'mic' | 'camera' | 'background';

interface FloatingDockProps {
  captureMode: CaptureMode;
  bgMode: BackgroundMode;
  pipCorner: PipCorner;
  screenShared: boolean;
  cameraEnabled: boolean;
  hasLiveCamera: boolean;
  canRecord: boolean;
  isRecording: boolean;
  isPaused: boolean;
  isCountingDown: boolean;
  micLevel: number;
  audioStatus: AudioCaptureStatus;
  noiseFilterEnabled: boolean;
  mirrorPreview: boolean;
  audioDevices: MediaDeviceSummary[];
  videoDevices: MediaDeviceSummary[];
  selectedAudioId: string;
  selectedVideoId: string;
  openMenu: DockOpenMenu;
  bgTriggerRef: RefObject<HTMLButtonElement | null>;
  onSetOpenMenu: (menu: DockOpenMenu) => void;
  onToggleMicMute: () => void;
  onSelectAudioDevice: (deviceId: string) => void;
  onToggleNoiseFilter: () => void;
  onToggleCamera: () => void;
  onSelectVideoDevice: (deviceId: string) => void;
  onToggleMirrorPreview: () => void;
  onSwitchScreen: () => void;
  onCyclePipCorner: () => void;
  onRecordClick: () => void;
  onTogglePause: () => void;
  backgroundPopover: ReactNode;
}

const PIP_CORNER_LABELS: Record<PipCorner, string> = {
  'bottom-right': 'Bottom Right',
  'bottom-left': 'Bottom Left',
  'top-right': 'Top Right',
  'top-left': 'Top Left',
};

export function FloatingDock({
  captureMode,
  bgMode,
  pipCorner,
  screenShared,
  cameraEnabled,
  hasLiveCamera,
  canRecord,
  isRecording,
  isPaused,
  isCountingDown,
  micLevel,
  audioStatus,
  noiseFilterEnabled,
  mirrorPreview,
  audioDevices,
  videoDevices,
  selectedAudioId,
  selectedVideoId,
  openMenu,
  bgTriggerRef,
  onSetOpenMenu,
  onToggleMicMute,
  onSelectAudioDevice,
  onToggleNoiseFilter,
  onToggleCamera,
  onSelectVideoDevice,
  onToggleMirrorPreview,
  onSwitchScreen,
  onCyclePipCorner,
  onRecordClick,
  onTogglePause,
  backgroundPopover,
}: FloatingDockProps) {
  const micMenuRef = useRef<HTMLDivElement | null>(null);
  const micTriggerRef = useRef<HTMLButtonElement | null>(null);
  const camMenuRef = useRef<HTMLDivElement | null>(null);
  const camTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (openMenu !== 'mic' && openMenu !== 'camera') return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (openMenu === 'mic') {
        if (micMenuRef.current?.contains(target) || micTriggerRef.current?.contains(target)) {
          return;
        }
      }
      if (openMenu === 'camera') {
        if (camMenuRef.current?.contains(target) || camTriggerRef.current?.contains(target)) {
          return;
        }
      }
      onSetOpenMenu('none');
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onSetOpenMenu('none');
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu, onSetOpenMenu]);

  const micOff = !audioStatus.micActive || audioStatus.micMuted;
  const camOff = !cameraEnabled || !hasLiveCamera;
  const showBgPill = captureMode === 'camera' || captureMode === 'screen-cam';
  const showScreenControls = captureMode !== 'camera' && screenShared;
  const bgActive = bgMode !== 'off';

  const rmsMultipliers = [0.65, 1.0, 0.78];

  const micStatusSummary = audioStatus.micActive
    ? audioStatus.micMuted
      ? 'Mic muted'
      : 'Mic active'
    : 'No mic';

  const tabAudioSummary =
    captureMode === 'camera'
      ? null
      : audioStatus.systemAudioActive
        ? 'Tab/System audio live'
        : 'No system audio';

  const shutterTitle = isCountingDown
    ? 'Cancel countdown (Esc)'
    : isRecording
      ? 'Stop recording'
      : canRecord
        ? 'Start recording'
        : captureMode === 'camera'
          ? 'Allow camera access to record'
          : 'Share a screen or window to record';

  return (
    <div className="dock-shell">
      {backgroundPopover}

      {openMenu === 'mic' && (
        <div
          ref={micMenuRef}
          className="dock-popover"
          role="dialog"
          aria-label="Microphone settings"
        >
          <span className="popover-section-label">Microphone</span>
          <div className="device-list">
            {audioDevices.length === 0 ? (
              <div className="audio-status-row">No microphones detected</div>
            ) : (
              audioDevices.map((device) => {
                const selected = device.deviceId === selectedAudioId;
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    className={`device-item${selected ? ' selected' : ''}`}
                    onClick={() => {
                      onSelectAudioDevice(device.deviceId);
                      onSetOpenMenu('none');
                    }}
                  >
                    <span className="device-item-name">{device.label}</span>
                    {selected && <Check size={14} style={{ flexShrink: 0 }} />}
                  </button>
                );
              })
            )}
          </div>

          <div className="popover-divider" />

          <div className="popover-toggle-row">
            <div>
              <div className="popover-toggle-title">Voice Polish</div>
              <div className="popover-toggle-sub">80Hz filter &amp; gentle leveling</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={noiseFilterEnabled}
              aria-label="Toggle Voice Polish"
              className={`switch-track${noiseFilterEnabled ? ' on' : ''}`}
              onClick={onToggleNoiseFilter}
            >
              <span className="switch-knob" />
            </button>
          </div>

          <div className="audio-status-row">
            <span>{micStatusSummary}</span>
            {tabAudioSummary && <span>{tabAudioSummary}</span>}
          </div>
        </div>
      )}

      {openMenu === 'camera' && (
        <div
          ref={camMenuRef}
          className="dock-popover"
          role="dialog"
          aria-label="Camera settings"
        >
          <span className="popover-section-label">Camera</span>
          <div className="device-list">
            {videoDevices.length === 0 ? (
              <div className="audio-status-row">No cameras detected</div>
            ) : (
              videoDevices.map((device) => {
                const selected = device.deviceId === selectedVideoId;
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    className={`device-item${selected ? ' selected' : ''}`}
                    onClick={() => {
                      onSelectVideoDevice(device.deviceId);
                      onSetOpenMenu('none');
                    }}
                  >
                    <span className="device-item-name">{device.label}</span>
                    {selected && <Check size={14} style={{ flexShrink: 0 }} />}
                  </button>
                );
              })
            )}
          </div>

          <div className="popover-divider" />

          <div className="popover-toggle-row">
            <div>
              <div className="popover-toggle-title">Mirror Preview</div>
              <div className="popover-toggle-sub">Recordings stay unmirrored</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={mirrorPreview}
              aria-label="Toggle Mirror Preview"
              className={`switch-track${mirrorPreview ? ' on' : ''}`}
              onClick={onToggleMirrorPreview}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>
      )}

      <div className="floating-dock" role="toolbar" aria-label="Studio controls">
        {/* Mic Split-Pill */}
        <div className={`dock-split-pill${micOff ? ' is-off' : ''}`}>
          <button
            type="button"
            className="dock-split-main"
            onClick={onToggleMicMute}
            aria-label={micOff ? 'Unmute microphone' : 'Mute microphone'}
            title={micOff ? 'Unmute microphone' : 'Mute microphone'}
          >
            {micOff ? <MicOff size={16} /> : <Mic size={16} />}
            <span className="rms-bars" aria-hidden="true">
              {rmsMultipliers.map((mult, idx) => {
                const activeLevel = micOff ? 0 : micLevel;
                const heightPx = Math.max(3, Math.min(13, Math.round(3 + activeLevel * 10 * mult)));
                return (
                  <span
                    key={idx}
                    className={`rms-bar${activeLevel > 0.08 ? ' active' : ''}`}
                    style={{ height: `${heightPx}px` }}
                  />
                );
              })}
            </span>
          </button>
          <button
            ref={micTriggerRef}
            type="button"
            className={`dock-split-caret${openMenu === 'mic' ? ' open' : ''}`}
            onClick={() => onSetOpenMenu(openMenu === 'mic' ? 'none' : 'mic')}
            aria-label="Select microphone"
            aria-expanded={openMenu === 'mic'}
          >
            <ChevronDown size={13} />
          </button>
        </div>

        {/* Camera Split-Pill */}
        <div className={`dock-split-pill${camOff ? ' is-off' : ''}`}>
          <button
            type="button"
            className="dock-split-main"
            onClick={onToggleCamera}
            aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
            title={camOff ? 'Turn camera on' : 'Turn camera off'}
          >
            {camOff ? <VideoOff size={16} /> : <Video size={16} />}
          </button>
          <button
            ref={camTriggerRef}
            type="button"
            className={`dock-split-caret${openMenu === 'camera' ? ' open' : ''}`}
            onClick={() => onSetOpenMenu(openMenu === 'camera' ? 'none' : 'camera')}
            aria-label="Select camera"
            aria-expanded={openMenu === 'camera'}
          >
            <ChevronDown size={13} />
          </button>
        </div>

        {/* Background Pill */}
        {showBgPill && (
          <button
            ref={bgTriggerRef}
            id="btn-background"
            type="button"
            className={`dock-pill-btn${openMenu === 'background' || bgActive ? ' active' : ''}`}
            aria-expanded={openMenu === 'background'}
            aria-label="Background studio"
            title="Background studio"
            onClick={() =>
              onSetOpenMenu(openMenu === 'background' ? 'none' : 'background')
            }
          >
            <Sparkles size={15} />
            <span className="bg-label-text">Background</span>
            {bgActive && <span className="active-dot" aria-hidden="true" />}
          </button>
        )}

        {/* Screen Switch & PiP Corner Controls */}
        {showScreenControls && (
          <>
            <button
              type="button"
              className="dock-icon-btn"
              onClick={onSwitchScreen}
              aria-label="Switch shared screen or window"
              title="Switch shared screen"
            >
              <Monitor size={16} />
            </button>

            {captureMode === 'screen-cam' && (
              <button
                type="button"
                className="dock-icon-btn"
                onClick={onCyclePipCorner}
                aria-label={`Move camera corner (${PIP_CORNER_LABELS[pipCorner]})`}
                title={`Camera corner: ${PIP_CORNER_LABELS[pipCorner]}`}
              >
                <LayoutGrid size={16} />
              </button>
            )}
          </>
        )}

        <span className="dock-divider" aria-hidden="true" />

        {/* Pause / Resume while Recording */}
        {isRecording && (
          <button
            id="btn-pause"
            type="button"
            className={`dock-icon-btn${isPaused ? ' active' : ''}`}
            onClick={onTogglePause}
            aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
            title={isPaused ? 'Resume recording' : 'Pause recording'}
          >
            {isPaused ? <Play size={16} /> : <Pause size={16} />}
          </button>
        )}

        {/* Hero Shutter Record / Stop Button */}
        <button
          id="btn-record"
          type="button"
          className={`shutter-btn${isRecording ? ' is-recording' : isCountingDown ? ' is-counting' : ''}`}
          disabled={!isRecording && !isCountingDown && !canRecord}
          onClick={onRecordClick}
          aria-label={shutterTitle}
          title={shutterTitle}
        >
          <span className="shutter-core" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
