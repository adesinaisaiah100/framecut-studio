import { CheckCircle2, Cpu, KeyRound, X } from 'lucide-react';
import type { AIProviderConfig, AIProviderType } from '../types/studio';

interface SettingsModalProps {
  aiConfig: AIProviderConfig;
  onUpdateAIConfig: (patch: Partial<AIProviderConfig>) => void;
  ffmpegStatus: { available: boolean; version: string };
  onClose: () => void;
}

const PROVIDERS: Array<{ id: AIProviderType; title: string; desc: string }> = [
  {
    id: 'studio',
    title: 'Built-in Studio Neural Synthesizer',
    desc: 'Instant offline architectural & bokeh backdrop generation with zero API keys.',
  },
  {
    id: 'gemini',
    title: 'Google Gemini Imagen 3',
    desc: 'Photorealistic 16:9 generative virtual studio sets via Imagen 3 API.',
  },
  {
    id: 'openai',
    title: 'OpenAI Images (DALL·E 3)',
    desc: 'High-resolution generative studio photography via OpenAI Images API.',
  },
  {
    id: 'custom',
    title: 'Custom OpenAI-Compatible Endpoint',
    desc: 'Connect Flux, ComfyUI proxy, or self-hosted Stable Diffusion image server.',
  },
];

export function SettingsModal({
  aiConfig,
  onUpdateAIConfig,
  ffmpegStatus,
  onClose,
}: SettingsModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel compact"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Studio Settings"
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={16} color="#e5a93c" />
            <h2 className="modal-title">AI Background &amp; Export Settings</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="section-block">
            <div className="section-title">AI Background Provider</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onUpdateAIConfig({ provider: p.id })}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    textAlign: 'left',
                    background:
                      aiConfig.provider === p.id
                        ? 'var(--bg-elevated)'
                        : 'var(--bg-panel)',
                    border:
                      aiConfig.provider === p.id
                        ? '1px solid var(--accent-amber)'
                        : '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {p.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {aiConfig.provider !== 'studio' && (
            <div className="section-block">
              <label style={{ fontSize: 12.5, fontWeight: 500 }}>
                API Key (stored locally in your browser)
              </label>
              <input
                type="password"
                className="field-input"
                placeholder="Paste your provider API key..."
                value={aiConfig.apiKey}
                onChange={(e) => onUpdateAIConfig({ apiKey: e.target.value })}
              />
            </div>
          )}

          {aiConfig.provider === 'custom' && (
            <div className="section-block">
              <label style={{ fontSize: 12.5, fontWeight: 500 }}>Endpoint URL</label>
              <input
                type="url"
                className="field-input"
                placeholder="https://your-server/v1/images/generations"
                value={aiConfig.customEndpoint}
                onChange={(e) => onUpdateAIConfig({ customEndpoint: e.target.value })}
              />
              <label style={{ fontSize: 12.5, fontWeight: 500 }}>Model Name</label>
              <input
                type="text"
                className="field-input"
                placeholder="flux-schnell"
                value={aiConfig.customModel}
                onChange={(e) => onUpdateAIConfig({ customModel: e.target.value })}
              />
            </div>
          )}

          <div className="ambient-card">
            {ffmpegStatus.available ? (
              <CheckCircle2 size={18} color="#38b87c" />
            ) : (
              <Cpu size={18} color="#e5a93c" />
            )}
            <div className="ambient-info">
              <div className="ambient-title">
                FFmpeg MP4 Export Pipeline:{' '}
                {ffmpegStatus.available ? 'Ready' : 'WebM Only'}
              </div>
              <div className="ambient-sub">
                {ffmpegStatus.available
                  ? ffmpegStatus.version
                  : 'Install ffmpeg on host to enable H.264 MP4 remuxing'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="primary-btn" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
