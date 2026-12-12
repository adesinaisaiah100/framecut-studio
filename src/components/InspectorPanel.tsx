import {
  Ban,
  Blend,
  Circle,
  Droplets,
  Image as ImageIcon,
  Sliders,
  Sparkles,
  Square,
  Upload,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type {
  AIProviderConfig,
  AmbientLightSample,
  AudioSettings,
  BackgroundItem,
  BlendSettings,
  CaptureMode,
  PresenterLayout,
  PresenterShape,
  RecordingSettings,
  TeleprompterSettings,
} from '../types/studio';

interface InspectorPanelProps {
  captureMode: CaptureMode;
  backgrounds: BackgroundItem[];
  activeBackgroundId: string;
  onSelectBackground: (item: BackgroundItem) => void;
  onClearBackground: () => void;
  onUploadBackground: (file: File) => void;
  onGenerateAIBackground: (prompt: string, style: string, lighting: string) => Promise<void>;
  isGeneratingAI: boolean;
  aiError: string | null;
  aiConfig: AIProviderConfig;
  blend: BlendSettings;
  onUpdateBlend: (patch: Partial<BlendSettings>) => void;
  onAutoBlend: () => void;
  ambientLight: AmbientLightSample;
  presenterLayout: PresenterLayout;
  onUpdatePresenterLayout: (patch: Partial<PresenterLayout>) => void;
  recordingSettings: RecordingSettings;
  onUpdateRecording: (patch: Partial<RecordingSettings>) => void;
  audioSettings: AudioSettings;
  audioDevices: MediaDeviceInfo[];
  onUpdateAudio: (patch: Partial<AudioSettings>) => void;
  teleprompter: TeleprompterSettings;
  onUpdateTeleprompter: (patch: Partial<TeleprompterSettings>) => void;
}

const AI_STYLES = [
  { id: 'architectural', label: 'Architectural' },
  { id: 'podcast', label: 'Podcast Studio' },
  { id: 'minimal-loft', label: 'Minimal Loft' },
  { id: 'botanical', label: 'Botanical' },
  { id: 'editorial', label: 'Editorial Dark' },
];

const AI_LIGHTINGS = [
  { id: 'warm-daylight', label: 'Morning Sun' },
  { id: 'tungsten-cozy', label: 'Warm Tungsten' },
  { id: 'golden-hour', label: 'Golden Hour' },
  { id: 'cool-twilight', label: 'Nordic Cool' },
];

const PROMPT_IDEAS = [
  'Warm sunlit Scandinavian home office with oak shelves and soft window shadows',
  'Cozy walnut podcast studio with soft amber practical lamps and acoustic slats',
  'Minimalist botanical greenhouse studio with travertine wall and creamy bokeh',
  'Moody dusk architectural concrete loft with warm brass floor lamp glow',
];

export function InspectorPanel({
  captureMode,
  backgrounds,
  activeBackgroundId,
  onSelectBackground,
  onClearBackground,
  onUploadBackground,
  onGenerateAIBackground,
  isGeneratingAI,
  aiError,
  aiConfig,
  blend,
  onUpdateBlend,
  onAutoBlend,
  ambientLight,
  presenterLayout,
  onUpdatePresenterLayout,
  recordingSettings,
  onUpdateRecording,
  audioSettings,
  audioDevices,
  onUpdateAudio,
  teleprompter,
  onUpdateTeleprompter,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<'scene' | 'blend' | 'framing'>('scene');
  const [prompt, setPrompt] = useState(PROMPT_IDEAS[0]);
  const [aiStyle, setAiStyle] = useState('architectural');
  const [aiLighting, setAiLighting] = useState('warm-daylight');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const ambientHex = `rgb(${Math.round(ambientLight.r * 255)}, ${Math.round(ambientLight.g * 255)}, ${Math.round(ambientLight.b * 255)})`;

  return (
    <aside className="inspector" aria-label="Studio Inspector">
      <div className="inspector-tabs" role="tablist">
        <button
          id="tab-scene"
          type="button"
          role="tab"
          aria-selected={tab === 'scene'}
          className={`inspector-tab ${tab === 'scene' ? 'active' : ''}`}
          onClick={() => setTab('scene')}
        >
          <ImageIcon size={14} />
          <span>Scene &amp; AI</span>
        </button>
        <button
          id="tab-blend"
          type="button"
          role="tab"
          aria-selected={tab === 'blend'}
          className={`inspector-tab ${tab === 'blend' ? 'active' : ''}`}
          onClick={() => setTab('blend')}
        >
          <Blend size={14} />
          <span>Blend</span>
        </button>
        <button
          id="tab-framing"
          type="button"
          role="tab"
          aria-selected={tab === 'framing'}
          className={`inspector-tab ${tab === 'framing' ? 'active' : ''}`}
          onClick={() => setTab('framing')}
        >
          <Sliders size={14} />
          <span>Studio</span>
        </button>
      </div>

      <div className="inspector-body">
        {tab === 'scene' && (
          <>
            {/* AI Virtual Background Generator */}
            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">AI Scene Generator</h2>
                <span className="section-meta">
                  {aiConfig.provider === 'studio'
                    ? 'Studio Engine'
                    : aiConfig.provider.toUpperCase()}
                </span>
              </div>

              <div className="ai-generator-box">
                <textarea
                  id="ai-prompt-input"
                  className="prompt-input"
                  placeholder="Describe your ideal studio background..."
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />

                <div className="style-chips" aria-label="Scene Style">
                  {AI_STYLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`style-chip ${aiStyle === s.id ? 'active' : ''}`}
                      onClick={() => setAiStyle(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="style-chips" aria-label="Lighting Temperature">
                  {AI_LIGHTINGS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      className={`style-chip ${aiLighting === l.id ? 'active' : ''}`}
                      onClick={() => setAiLighting(l.id)}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>

                {aiError && (
                  <div style={{ fontSize: 11.5, color: '#ff8a80' }}>{aiError}</div>
                )}

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    id="btn-generate-ai-bg"
                    type="button"
                    className="primary-btn"
                    style={{ flex: 1 }}
                    disabled={isGeneratingAI || !prompt.trim()}
                    onClick={() => onGenerateAIBackground(prompt, aiStyle, aiLighting)}
                  >
                    <Wand2 size={15} />
                    <span>
                      {isGeneratingAI ? 'Synthesizing Set…' : 'Generate & Blend'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Cycle prompt inspiration"
                    onClick={() => {
                      const idx = PROMPT_IDEAS.indexOf(prompt);
                      setPrompt(PROMPT_IDEAS[(idx + 1) % PROMPT_IDEAS.length]);
                    }}
                  >
                    <Sparkles size={14} />
                  </button>
                </div>
              </div>
            </section>

            {/* Curated Virtual Sets & Custom Upload */}
            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Virtual Sets</h2>
                <button
                  id="btn-upload-bg"
                  type="button"
                  className="style-chip"
                  onClick={() => fileInputRef.current?.click()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <Upload size={11} />
                  Upload Image / Video
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadBackground(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="bg-grid">
                <button
                  id="bg-none"
                  type="button"
                  className={`bg-card ${activeBackgroundId === 'none' ? 'active' : ''}`}
                  onClick={onClearBackground}
                >
                  <div className="bg-card-fill">
                    <Ban size={18} />
                    <span>Original Room</span>
                  </div>
                </button>

                {backgrounds.map((item) => (
                  <button
                    key={item.id}
                    id={`bg-${item.id}`}
                    type="button"
                    className={`bg-card ${activeBackgroundId === item.id ? 'active' : ''}`}
                    onClick={() => onSelectBackground(item)}
                  >
                    {item.src ? (
                      item.isVideo ? (
                        <video
                          src={item.src}
                          muted
                          loop
                          autoPlay
                          playsInline
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <img src={item.src} alt={item.name} />
                      )
                    ) : item.kind === 'blur' ? (
                      <div
                        className="bg-card-fill"
                        style={{
                          background:
                            'radial-gradient(circle at 35% 35%, #2f3542, #16181f)',
                        }}
                      >
                        <Droplets size={18} color="#e5a93c" />
                      </div>
                    ) : (
                      <div
                        className="bg-card-fill"
                        style={{ backgroundColor: item.color ?? '#00b140' }}
                      />
                    )}
                    <div className="bg-card-label">{item.name}</div>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'blend' && (
          <>
            {/* Live Background Ambient Light Analysis */}
            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Natural Composite Engine</h2>
                <button
                  id="btn-auto-blend"
                  type="button"
                  className="style-chip active"
                  onClick={onAutoBlend}
                >
                  Auto-Harmonize
                </button>
              </div>

              <div className="ambient-card">
                <div
                  className="ambient-swatch"
                  style={{ backgroundColor: ambientHex }}
                />
                <div className="ambient-info">
                  <div className="ambient-title">Scene Ambient Lighting</div>
                  <div className="ambient-sub">
                    {ambientLight.kelvin}K · Luma {Math.round(ambientLight.luma * 100)}%
                  </div>
                </div>
              </div>
            </section>

            {/* Primary Seamless Blending Sliders */}
            <section className="section-block">
              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Hollywood Light Wrap</span>
                  <span className="slider-val">{Math.round(blend.lightWrap * 100)}%</span>
                </div>
                <input
                  id="slider-light-wrap"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.lightWrap}
                  onChange={(e) => onUpdateBlend({ lightWrap: Number(e.target.value) })}
                />
                <div className="slider-hint">
                  Bleeds soft scene light over hair &amp; shoulders so edges never look pasted.
                </div>
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Ambient Color &amp; Exposure Match</span>
                  <span className="slider-val">{Math.round(blend.colorMatch * 100)}%</span>
                </div>
                <input
                  id="slider-color-match"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.colorMatch}
                  onChange={(e) => onUpdateBlend({ colorMatch: Number(e.target.value) })}
                />
                <div className="slider-hint">
                  Matches your shadows and color temperature to the virtual set.
                </div>
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Edge Spill Suppression</span>
                  <span className="slider-val">
                    {Math.round(blend.spillSuppression * 100)}%
                  </span>
                </div>
                <input
                  id="slider-spill"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.spillSuppression}
                  onChange={(e) =>
                    onUpdateBlend({ spillSuppression: Number(e.target.value) })
                  }
                />
                <div className="slider-hint">
                  Neutralizes original room wall halo in fine hair strands.
                </div>
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Bilateral Edge Feather</span>
                  <span className="slider-val">{Math.round(blend.edgeFeather * 100)}%</span>
                </div>
                <input
                  id="slider-feather"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.edgeFeather}
                  onChange={(e) => onUpdateBlend({ edgeFeather: Number(e.target.value) })}
                />
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Background Lens Bokeh</span>
                  <span className="slider-val">{Math.round(blend.bgBokeh * 100)}%</span>
                </div>
                <input
                  id="slider-bokeh"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.bgBokeh}
                  onChange={(e) => onUpdateBlend({ bgBokeh: Number(e.target.value) })}
                />
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Temporal Anti-Flicker</span>
                  <span className="slider-val">
                    {Math.round(blend.temporalSmooth * 100)}%
                  </span>
                </div>
                <input
                  id="slider-temporal"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.temporalSmooth}
                  onChange={(e) =>
                    onUpdateBlend({ temporalSmooth: Number(e.target.value) })
                  }
                />
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Unified Sensor Grain</span>
                  <span className="slider-val">{Math.round(blend.filmGrain * 100)}%</span>
                </div>
                <input
                  id="slider-grain"
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blend.filmGrain}
                  onChange={(e) => onUpdateBlend({ filmGrain: Number(e.target.value) })}
                />
              </div>

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Matte Cutoff Threshold</span>
                  <span className="slider-val">{Math.round(blend.maskThreshold * 100)}%</span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0.18}
                  max={0.82}
                  step={0.01}
                  value={blend.maskThreshold}
                  onChange={(e) =>
                    onUpdateBlend({ maskThreshold: Number(e.target.value) })
                  }
                />
              </div>
            </section>

            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Subject Polish</h2>
              </div>
              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Exposure</span>
                  <span className="slider-val">
                    {blend.subjectExposure >= 0 ? '+' : ''}
                    {blend.subjectExposure.toFixed(2)} EV
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={blend.subjectExposure}
                  onChange={(e) =>
                    onUpdateBlend({ subjectExposure: Number(e.target.value) })
                  }
                />
              </div>
              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Warmth</span>
                  <span className="slider-val">
                    {blend.subjectWarmth >= 0 ? '+' : ''}
                    {Math.round(blend.subjectWarmth * 100)}
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={blend.subjectWarmth}
                  onChange={(e) =>
                    onUpdateBlend({ subjectWarmth: Number(e.target.value) })
                  }
                />
              </div>
            </section>
          </>
        )}

        {tab === 'framing' && (
          <>
            {captureMode === 'screen-cutout' && (
              <section className="section-block">
                <div className="section-header">
                  <h2 className="section-title">Cutout Presenter Overlay</h2>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {(
                    [
                      { id: 'silhouette', label: 'Cutout', icon: UserCheck },
                      { id: 'rounded', label: 'Card', icon: Square },
                      { id: 'circle', label: 'Circle', icon: Circle },
                    ] as Array<{ id: PresenterShape; label: string; icon: typeof Circle }>
                  ).map((shape) => {
                    const Icon = shape.icon;
                    return (
                      <button
                        key={shape.id}
                        type="button"
                        className={`secondary-btn ${presenterLayout.shape === shape.id ? 'active' : ''}`}
                        style={{
                          borderColor:
                            presenterLayout.shape === shape.id
                              ? 'var(--accent-amber)'
                              : undefined,
                          color:
                            presenterLayout.shape === shape.id
                              ? 'var(--accent-amber)'
                              : undefined,
                        }}
                        onClick={() => onUpdatePresenterLayout({ shape: shape.id })}
                      >
                        <Icon size={14} />
                        <span>{shape.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="slider-row">
                  <div className="slider-top">
                    <span className="slider-label">Presenter Size</span>
                    <span className="slider-val">
                      {Math.round(presenterLayout.scale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={0.2}
                    max={0.72}
                    step={0.01}
                    value={presenterLayout.scale}
                    onChange={(e) =>
                      onUpdatePresenterLayout({ scale: Number(e.target.value) })
                    }
                  />
                </div>

                <div className="toggle-row">
                  <span style={{ fontSize: 12.5 }}>Grounded Contact Shadow</span>
                  <button
                    type="button"
                    className={`toggle-switch ${presenterLayout.shadow ? 'on' : ''}`}
                    onClick={() =>
                      onUpdatePresenterLayout({ shadow: !presenterLayout.shadow })
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </section>
            )}

            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Camera &amp; Capture</h2>
              </div>

              <div className="toggle-row">
                <span style={{ fontSize: 12.5 }}>Mirror Camera Horizontally</span>
                <button
                  type="button"
                  className={`toggle-switch ${recordingSettings.mirrorCamera ? 'on' : ''}`}
                  onClick={() =>
                    onUpdateRecording({ mirrorCamera: !recordingSettings.mirrorCamera })
                  }
                >
                  <span className="toggle-knob" />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="slider-row">
                  <span className="slider-label" style={{ fontSize: 12 }}>
                    Frame Rate
                  </span>
                  <select
                    className="select-compact"
                    value={recordingSettings.fps}
                    onChange={(e) =>
                      onUpdateRecording({ fps: Number(e.target.value) as 30 | 60 })
                    }
                  >
                    <option value={30}>30 fps</option>
                    <option value={60}>60 fps</option>
                  </select>
                </div>

                <div className="slider-row">
                  <span className="slider-label" style={{ fontSize: 12 }}>
                    Video Bitrate
                  </span>
                  <select
                    className="select-compact"
                    value={recordingSettings.bitrateMbps}
                    onChange={(e) =>
                      onUpdateRecording({
                        bitrateMbps: Number(e.target.value) as 6 | 12 | 20,
                      })
                    }
                  >
                    <option value={6}>6 Mbps (Web)</option>
                    <option value={12}>12 Mbps (Studio)</option>
                    <option value={20}>20 Mbps (Master)</option>
                  </select>
                </div>
              </div>
            </section>

            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Audio Chain</h2>
              </div>

              {audioDevices.length > 0 && (
                <select
                  className="select-compact"
                  value={audioSettings.selectedDeviceId}
                  onChange={(e) =>
                    onUpdateAudio({ selectedDeviceId: e.target.value })
                  }
                  style={{ width: '100%' }}
                >
                  <option value="">Default Microphone</option>
                  {audioDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                    </option>
                  ))}
                </select>
              )}

              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Mic Gain</span>
                  <span className="slider-val">
                    {Math.round(audioSettings.gain * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={2}
                  step={0.05}
                  value={audioSettings.gain}
                  onChange={(e) => onUpdateAudio({ gain: Number(e.target.value) })}
                />
              </div>
            </section>

            <section className="section-block">
              <div className="section-header">
                <h2 className="section-title">Teleprompter Script</h2>
              </div>
              <textarea
                className="prompt-input"
                style={{ minHeight: 90 }}
                value={teleprompter.script}
                onChange={(e) => onUpdateTeleprompter({ script: e.target.value })}
              />
              <div className="slider-row">
                <div className="slider-top">
                  <span className="slider-label">Scroll Speed</span>
                  <span className="slider-val">{teleprompter.speed} px/s</span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={12}
                  max={90}
                  step={2}
                  value={teleprompter.speed}
                  onChange={(e) =>
                    onUpdateTeleprompter({ speed: Number(e.target.value) })
                  }
                />
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
