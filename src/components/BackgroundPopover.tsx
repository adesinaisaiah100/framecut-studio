import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  Check,
  Key,
  Loader2,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  BackgroundMode,
  BackgroundPlate,
  GeminiImageModel,
} from '../types/studio';

interface BackgroundPopoverProps {
  isOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  bgMode: BackgroundMode;
  onChangeBgMode: (mode: BackgroundMode) => void;
  blurStrength: number;
  onChangeBlurStrength: (value: number) => void;
  naturalBlend: number;
  onChangeNaturalBlend: (value: number) => void;
  depthBlur: number;
  onChangeDepthBlur: (value: number) => void;
  aiPrompt: string;
  onChangeAiPrompt: (prompt: string) => void;
  aiModel: GeminiImageModel;
  onChangeAiModel: (model: GeminiImageModel) => void;
  apiKey: string;
  onSaveApiKey: (key: string) => void;
  onClearApiKey: () => void;
  isGenerating: boolean;
  aiError: string | null;
  hasLiveCamera: boolean;
  bgPlates: BackgroundPlate[];
  activePlateId: string | null;
  onSelectPlate: (plate: BackgroundPlate) => void;
  onGenerateAi: (overrideKey?: string) => void;
  onCancelAi: () => void;
  onUploadImage: (file: File) => void;
  onClose: () => void;
}

const QUICK_CHIPS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Sunlit Atelier',
    prompt:
      'Sunlit architectural atelier with warm oak shelving, linen textures, and soft directional window light',
  },
  {
    label: 'Minimal Loft',
    prompt:
      'Minimalist modern loft with matte plaster walls, clean geometric framing, and diffused northern daylight',
  },
  {
    label: 'Warm Studio',
    prompt:
      'Warm creative studio room with dark walnut paneling, acoustic felt, and soft practical tungsten lamp glow',
  },
];

const MODEL_OPTIONS: Array<{ value: GeminiImageModel; label: string }> = [
  { value: 'gemini-nano-banana-3', label: 'Nano Banana 3' },
  { value: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
  { value: 'gemini-3.1-flash-image', label: 'Nano Banana 2' },
];

const BG_TABS: Array<{ value: BackgroundMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'blur', label: 'Blur' },
  { value: 'ai', label: 'AI Studio' },
  { value: 'image', label: 'Image' },
];

export function BackgroundPopover({
  isOpen,
  triggerRef,
  bgMode,
  onChangeBgMode,
  blurStrength,
  onChangeBlurStrength,
  naturalBlend,
  onChangeNaturalBlend,
  depthBlur,
  onChangeDepthBlur,
  aiPrompt,
  onChangeAiPrompt,
  aiModel,
  onChangeAiModel,
  apiKey,
  onSaveApiKey,
  onClearApiKey,
  isGenerating,
  aiError,
  hasLiveCamera,
  bgPlates,
  activePlateId,
  onSelectPlate,
  onGenerateAi,
  onCancelAi,
  onUploadImage,
  onClose,
}: BackgroundPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [keyExpanded, setKeyExpanded] = useState<boolean>(false);
  const [keyDraft, setKeyDraft] = useState<string | null>(null);

  const effectiveKeyDraft = keyDraft ?? apiKey;
  const isKeyEditorOpen = !apiKey || keyExpanded;

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, triggerRef]);

  if (!isOpen) return null;

  const activePlate = bgPlates.find((p) => p.id === activePlateId) ?? null;
  const showUnifiedBlendSliders =
    (bgMode === 'ai' || bgMode === 'image') && activePlate !== null;

  const handleSaveKey = () => {
    const trimmed = effectiveKeyDraft.trim();
    if (!trimmed) return;
    onSaveApiKey(trimmed);
    setKeyDraft(null);
    setKeyExpanded(false);
  };

  const handleClearKey = () => {
    setKeyDraft(null);
    onClearApiKey();
    setKeyExpanded(true);
  };

  const handleGenerateClick = () => {
    const trimmedDraft = effectiveKeyDraft.trim();
    if (!apiKey && trimmedDraft) {
      onSaveApiKey(trimmedDraft);
      setKeyDraft(null);
      setKeyExpanded(false);
      onGenerateAi(trimmedDraft);
      return;
    }
    if (!apiKey && !trimmedDraft) {
      setKeyExpanded(true);
    }
    onGenerateAi();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      onUploadImage(file);
    }
  };

  return (
    <div
      ref={popoverRef}
      className="bg-popover"
      role="dialog"
      aria-label="Background studio controls"
    >
      <div className="bg-tabs" role="tablist" aria-label="Background mode">
        {BG_TABS.map((tab) => {
          const active = bgMode === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              className={`bg-tab-btn${active ? ' active' : ''}`}
              onClick={() => onChangeBgMode(tab.value)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {bgMode === 'off' && (
        <p className="bg-inline-note">
          Showing raw camera feed with zero background filtering.
        </p>
      )}

      {bgMode === 'blur' && (
        <div className="bg-panel-body">
          <div className="slider-control">
            <div className="slider-header">
              <label htmlFor="slider-blur-strength" className="slider-label">
                Blur Strength
              </label>
              <span className="slider-value tabular-nums">
                {Math.round(blurStrength * 100)}%
              </span>
            </div>
            <input
              id="slider-blur-strength"
              type="range"
              className="minimal-slider"
              min={0}
              max={100}
              value={Math.round(blurStrength * 100)}
              onChange={(e) => onChangeBlurStrength(Number(e.target.value) / 100)}
            />
          </div>
        </div>
      )}

      {bgMode === 'ai' && (
        <div className="bg-panel-body">
          <textarea
            className="bg-prompt-textarea"
            placeholder="Describe a studio room matching your lighting..."
            value={aiPrompt}
            onChange={(e) => onChangeAiPrompt(e.target.value)}
            aria-label="AI Studio scene description"
          />

          <div className="bg-chips-row">
            {QUICK_CHIPS.map((chip) => {
              const active = aiPrompt.trim() === chip.prompt;
              return (
                <button
                  key={chip.label}
                  type="button"
                  className={`bg-chip-btn${active ? ' active' : ''}`}
                  onClick={() => onChangeAiPrompt(chip.prompt)}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <div className="bg-generate-row">
            <button
              type="button"
              className="btn-primary-pill bg-generate-btn"
              disabled={isGenerating}
              onClick={handleGenerateClick}
            >
              {isGenerating ? (
                <>
                  <Loader2 size={14} className="spin-icon" />
                  Matching camera &amp; generating...
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  Match Camera &amp; Generate
                </>
              )}
            </button>

            {isGenerating && (
              <button
                type="button"
                className="btn-secondary-pill"
                onClick={onCancelAi}
              >
                Cancel
              </button>
            )}
          </div>

          {!hasLiveCamera && (
            <p className="bg-inline-note">
              Generates scene without camera match until camera is active
            </p>
          )}

          {aiError && (
            <div className="bg-inline-error" role="alert">
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{aiError}</span>
            </div>
          )}

          {bgPlates.length > 0 && (
            <div className="plates-strip" aria-label="Session background plates">
              {bgPlates.map((plate) => {
                const selected = plate.id === activePlateId;
                return (
                  <button
                    key={plate.id}
                    type="button"
                    className={`plate-thumb${selected ? ' active' : ''}`}
                    title={plate.prompt || 'Studio plate'}
                    aria-pressed={selected}
                    onClick={() => onSelectPlate(plate)}
                  >
                    <img src={plate.url} alt={plate.prompt || 'Generated studio background'} />
                  </button>
                );
              })}
            </div>
          )}

          <div className="gemini-footer">
            {!isKeyEditorOpen ? (
              <div className="gemini-key-summary">
                <span className="gemini-key-status">
                  <Check size={13} />
                  API key saved
                </span>
                <button
                  type="button"
                  className="btn-mini-pill"
                  onClick={() => {
                    setKeyDraft(apiKey);
                    setKeyExpanded(true);
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="gemini-key-form">
                <div className="gemini-key-input-row">
                  <Key size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  <input
                    type="password"
                    className="gemini-input"
                    placeholder="Gemini API key"
                    value={effectiveKeyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveKey();
                      }
                    }}
                    aria-label="Gemini API key"
                  />
                  <button
                    type="button"
                    className="btn-mini-pill solid"
                    onClick={handleSaveKey}
                  >
                    Save
                  </button>
                  {(apiKey || effectiveKeyDraft) && (
                    <button
                      type="button"
                      className="btn-mini-pill"
                      onClick={handleClearKey}
                    >
                      Clear
                    </button>
                  )}
                </div>

                <select
                  className="gemini-select"
                  value={aiModel}
                  onChange={(e) => onChangeAiModel(e.target.value as GeminiImageModel)}
                  aria-label="Gemini image model"
                >
                  {MODEL_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>

                <p className="gemini-tier-note">
                  Stored locally in browser · Paid Gemini tier
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {bgMode === 'image' && (
        <div className="bg-panel-body">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only-input"
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn-secondary-pill"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            Upload Image
          </button>

          {aiError && (
            <div className="bg-inline-error" role="alert">
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{aiError}</span>
            </div>
          )}

          {bgPlates.length > 0 && (
            <div className="plates-strip" aria-label="Background plates">
              {bgPlates.map((plate) => {
                const selected = plate.id === activePlateId;
                return (
                  <button
                    key={plate.id}
                    type="button"
                    className={`plate-thumb${selected ? ' active' : ''}`}
                    title={plate.prompt || 'Uploaded image'}
                    aria-pressed={selected}
                    onClick={() => onSelectPlate(plate)}
                  >
                    <img src={plate.url} alt={plate.prompt || 'Background plate'} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showUnifiedBlendSliders && (
        <div className="blend-sliders">
          <div className="slider-control">
            <div className="slider-header">
              <label htmlFor="slider-natural-blend" className="slider-label">
                Natural Blend
              </label>
              <span className="slider-value tabular-nums">
                {Math.round(naturalBlend * 100)}%
              </span>
            </div>
            <input
              id="slider-natural-blend"
              type="range"
              className="minimal-slider"
              min={0}
              max={100}
              value={Math.round(naturalBlend * 100)}
              onChange={(e) => onChangeNaturalBlend(Number(e.target.value) / 100)}
            />
          </div>

          <div className="slider-control">
            <div className="slider-header">
              <label htmlFor="slider-depth-blur" className="slider-label">
                Depth Blur
              </label>
              <span className="slider-value tabular-nums">
                {Math.round(depthBlur * 100)}%
              </span>
            </div>
            <input
              id="slider-depth-blur"
              type="range"
              className="minimal-slider"
              min={0}
              max={100}
              value={Math.round(depthBlur * 100)}
              onChange={(e) => onChangeDepthBlur(Number(e.target.value) / 100)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
