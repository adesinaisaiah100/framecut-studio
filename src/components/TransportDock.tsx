import {
  Camera,
  Flag,
  Mic,
  MicOff,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react';
import type { AspectPreset, AudioSettings, RecordingSettings, ResolutionPreset } from '../types/studio';

interface TransportDockProps {
  isRecording: boolean;
  isPaused: boolean;
  isCountingDown: boolean;
  audioLevel: number;
  audioSettings: AudioSettings;
  onUpdateAudio: (patch: Partial<AudioSettings>) => void;
  aspectPreset: AspectPreset;
  onChangeAspect: (preset: AspectPreset) => void;
  recordingSettings: RecordingSettings;
  onUpdateRecording: (patch: Partial<RecordingSettings>) => void;
  onToggleRecord: () => void;
  onTogglePause: () => void;
  onAddMarker: () => void;
  onCaptureSnapshot: () => void;
}

const ASPECTS: Array<{ id: AspectPreset; label: string }> = [
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: 'custom', label: 'Cut' },
];

export function TransportDock({
  isRecording,
  isPaused,
  isCountingDown,
  audioLevel,
  audioSettings,
  onUpdateAudio,
  aspectPreset,
  onChangeAspect,
  recordingSettings,
  onUpdateRecording,
  onToggleRecord,
  onTogglePause,
  onAddMarker,
  onCaptureSnapshot,
}: TransportDockProps) {
  const barCount = 12;

  return (
    <div className="transport-dock">
      {/* Left: Audio controls & real-time VU meter */}
      <div className="dock-section">
        <button
          id="btn-mic-mute"
          type="button"
          className={`icon-btn ${audioSettings.muted ? 'danger' : ''}`}
          onClick={() => onUpdateAudio({ muted: !audioSettings.muted })}
          title={audioSettings.muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {audioSettings.muted ? <MicOff size={15} /> : <Mic size={15} />}
        </button>

        <div className="vu-meter" aria-label="Microphone audio level">
          {Array.from({ length: barCount }).map((_, idx) => {
            const threshold = (idx + 1) / barCount;
            const lit = !audioSettings.muted && audioLevel >= threshold * 0.85;
            const color =
              idx >= 10 ? '#e8453c' : idx >= 7 ? '#e5a93c' : '#38b87c';
            return (
              <div
                key={idx}
                className="vu-bar"
                style={{
                  height: `${6 + Math.round((idx / barCount) * 11)}px`,
                  backgroundColor: lit ? color : 'rgba(255,255,255,0.12)',
                }}
              />
            );
          })}
        </div>

        <button
          id="btn-voice-polish"
          type="button"
          className={`chip-btn ${audioSettings.voicePolish ? 'active' : ''}`}
          onClick={() => onUpdateAudio({ voicePolish: !audioSettings.voicePolish })}
          title="80Hz High-Pass Filter + Broadcast Voice Compressor"
        >
          <Sparkles size={13} />
          <span>Voice Polish</span>
        </button>
      </div>

      {/* Center: Primary Recording Transport */}
      <div className="dock-section">
        <button
          id="btn-record-toggle"
          type="button"
          className={`rec-trigger ${isRecording ? 'recording' : ''}`}
          onClick={onToggleRecord}
          disabled={isCountingDown}
        >
          <span className="rec-trigger-dot" />
          <span>
            {isCountingDown
              ? 'Get Ready…'
              : isRecording
                ? 'Stop Recording'
                : 'Start Recording'}
          </span>
        </button>

        <button
          id="btn-pause-record"
          type="button"
          className="icon-btn"
          onClick={onTogglePause}
          disabled={!isRecording}
          title={isPaused ? 'Resume recording' : 'Pause recording'}
        >
          {isPaused ? <Play size={15} /> : <Pause size={15} />}
        </button>

        <button
          id="btn-add-marker"
          type="button"
          className="icon-btn"
          onClick={onAddMarker}
          disabled={!isRecording}
          title="Drop Chapter Marker (M)"
        >
          <Flag size={15} />
        </button>

        <button
          id="btn-snapshot"
          type="button"
          className="icon-btn"
          onClick={onCaptureSnapshot}
          title="Save PNG Still Snapshot"
        >
          <Camera size={15} />
        </button>
      </div>

      {/* Right: Aspect Framing & Quality */}
      <div className="dock-section">
        <div className="aspect-pills" role="group" aria-label="Output Aspect Ratio">
          {ASPECTS.map((a) => (
            <button
              key={a.id}
              id={`aspect-${a.id}`}
              type="button"
              className={`aspect-pill ${aspectPreset === a.id ? 'active' : ''}`}
              onClick={() => onChangeAspect(a.id)}
              disabled={isRecording}
            >
              {a.label}
            </button>
          ))}
        </div>

        <select
          id="select-resolution"
          className="select-compact"
          value={recordingSettings.resolution}
          disabled={isRecording}
          onChange={(e) =>
            onUpdateRecording({ resolution: e.target.value as ResolutionPreset })
          }
          aria-label="Recording Resolution"
        >
          <option value="720p">720p</option>
          <option value="1080p">1080p</option>
          <option value="4k">1440p QHD</option>
        </select>

        <select
          id="select-countdown"
          className="select-compact"
          value={recordingSettings.countdownSeconds}
          disabled={isRecording}
          onChange={(e) =>
            onUpdateRecording({
              countdownSeconds: Number(e.target.value) as 0 | 3 | 5,
            })
          }
          aria-label="Countdown Timer"
        >
          <option value={0}>0s</option>
          <option value={3}>3s</option>
          <option value={5}>5s</option>
        </select>
      </div>
    </div>
  );
}
