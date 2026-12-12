import loftBgUrl from '../assets/backgrounds/architectural-loft.jpg';
import libraryBgUrl from '../assets/backgrounds/editorial-library.jpg';
import podcastBgUrl from '../assets/backgrounds/podcast-studio.jpg';
import atelierBgUrl from '../assets/backgrounds/sunlit-atelier.jpg';

export type CaptureMode = 'camera' | 'screen-cutout' | 'screen' | 'cutout-crop';

export type AspectPreset = '16:9' | '9:16' | '1:1' | '4:5' | 'custom';

export type BackgroundKind =
  | 'none'
  | 'blur'
  | 'preset'
  | 'ai'
  | 'upload'
  | 'color'
  | 'chroma';

export type PresenterShape = 'silhouette' | 'rounded' | 'circle';

export type ResolutionPreset = '720p' | '1080p' | '4k';

export type AIProviderType = 'studio' | 'openai' | 'gemini' | 'custom';

export interface CropRect {
  /** Normalized 0..1 coordinates on the 16:9 stage */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PresenterLayout {
  /** Normalized 0..1 center/box on stage for Screen + Cutout mode */
  x: number;
  y: number;
  scale: number;
  shape: PresenterShape;
  shadow: boolean;
}

export interface BlendSettings {
  /** 0..1: Wraps background light onto subject edges so composite feels shot-in-camera */
  lightWrap: number;
  /** 0..1: Harmonizes subject color temperature & shadows to match virtual background */
  colorMatch: number;
  /** 0..1: Bilateral edge feather & hair contour refinement */
  edgeFeather: number;
  /** 0..1: Removes original room fringe/halo color spill around hair & shoulders */
  spillSuppression: number;
  /** 0..1: Optical lens bokeh blur on virtual background */
  bgBokeh: number;
  /** 0..1: Motion-adaptive temporal smoothing to prevent mask flicker */
  temporalSmooth: number;
  /** 0..1: Unified fine camera sensor grain across foreground and background */
  filmGrain: number;
  /** 0.15..0.85: Matte edge threshold */
  maskThreshold: number;
  /** -0.5..0.5: Subtle subject exposure balance */
  subjectExposure: number;
  /** -0.5..0.5: Subtle subject warmth offset */
  subjectWarmth: number;
}

export interface BackgroundItem {
  id: string;
  name: string;
  kind: BackgroundKind;
  src?: string;
  color?: string;
  prompt?: string;
  lightingTemp?: string;
  recommendedBlend?: Partial<BlendSettings>;
  isVideo?: boolean;
  createdAt?: number;
}

export interface AmbientLightSample {
  /** 0..1 normalized RGB average of virtual background */
  r: number;
  g: number;
  b: number;
  /** 0..1 overall background luminance */
  luma: number;
  /** Estimated Kelvin for UI readout */
  kelvin: number;
}

export interface AIProviderConfig {
  provider: AIProviderType;
  apiKey: string;
  customEndpoint: string;
  customModel: string;
}

export interface AudioSettings {
  muted: boolean;
  gain: number; // 0..2
  voicePolish: boolean; // high-pass + broadcast compressor
  includeSystemAudio: boolean;
  selectedDeviceId: string;
}

export interface RecordingSettings {
  resolution: ResolutionPreset;
  fps: 30 | 60;
  countdownSeconds: 0 | 3 | 5;
  mirrorCamera: boolean;
  bitrateMbps: 6 | 12 | 20;
}

export interface TeleprompterSettings {
  enabled: boolean;
  playing: boolean;
  speed: number; // px/sec
  fontSize: number; // px
  opacity: number; // 0.3..0.95
  script: string;
}

export interface ChapterMarker {
  id: string;
  timeSec: number;
  label: string;
}

export interface RecordedTake {
  id: string;
  title: string;
  createdAt: number;
  durationSec: number;
  width: number;
  height: number;
  aspectPreset: AspectPreset;
  captureMode: CaptureMode;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl: string;
  markers: ChapterMarker[];
  trimStartSec: number;
  trimEndSec: number;
  blob: Blob;
}

export const DEFAULT_BLEND_SETTINGS: BlendSettings = {
  lightWrap: 0.62,
  colorMatch: 0.54,
  edgeFeather: 0.48,
  spillSuppression: 0.68,
  bgBokeh: 0.32,
  temporalSmooth: 0.58,
  filmGrain: 0.16,
  maskThreshold: 0.46,
  subjectExposure: 0.0,
  subjectWarmth: 0.0,
};

export const PRESET_BACKGROUNDS: BackgroundItem[] = [
  {
    id: 'preset-loft',
    name: 'Architectural Loft',
    kind: 'preset',
    src: loftBgUrl,
    lightingTemp: '4400K Warm Daylight',
    recommendedBlend: {
      lightWrap: 0.65,
      colorMatch: 0.55,
      bgBokeh: 0.28,
      spillSuppression: 0.7,
      filmGrain: 0.14,
    },
  },
  {
    id: 'preset-podcast',
    name: 'Walnut Podcast Studio',
    kind: 'preset',
    src: podcastBgUrl,
    lightingTemp: '3000K Warm Tungsten',
    recommendedBlend: {
      lightWrap: 0.58,
      colorMatch: 0.64,
      bgBokeh: 0.22,
      spillSuppression: 0.72,
      filmGrain: 0.2,
    },
  },
  {
    id: 'preset-atelier',
    name: 'Sunlit Atelier',
    kind: 'preset',
    src: atelierBgUrl,
    lightingTemp: '4800K Golden Sun',
    recommendedBlend: {
      lightWrap: 0.72,
      colorMatch: 0.52,
      bgBokeh: 0.34,
      spillSuppression: 0.68,
      filmGrain: 0.14,
    },
  },
  {
    id: 'preset-library',
    name: 'Editorial Study',
    kind: 'preset',
    src: libraryBgUrl,
    lightingTemp: '3200K Moody Brass',
    recommendedBlend: {
      lightWrap: 0.52,
      colorMatch: 0.62,
      bgBokeh: 0.3,
      spillSuppression: 0.74,
      filmGrain: 0.22,
    },
  },
  {
    id: 'preset-blur',
    name: 'Optical Lens Blur',
    kind: 'blur',
    lightingTemp: 'Natural Room',
    recommendedBlend: {
      lightWrap: 0.35,
      colorMatch: 0.0,
      bgBokeh: 0.68,
      spillSuppression: 0.35,
      filmGrain: 0.1,
    },
  },
  {
    id: 'preset-chroma',
    name: 'Clean Cutout Key',
    kind: 'chroma',
    color: '#00b140',
    lightingTemp: 'Broadcast Green',
    recommendedBlend: {
      lightWrap: 0.0,
      colorMatch: 0.0,
      bgBokeh: 0.0,
      spillSuppression: 0.5,
      filmGrain: 0.0,
    },
  },
];
