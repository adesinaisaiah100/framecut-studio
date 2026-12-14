export type CaptureMode = 'camera' | 'screen' | 'screen-cam';

export type BackgroundMode = 'off' | 'blur' | 'ai' | 'image';

export type ResolutionPreset = '1080p' | '720p';

export type QualityPreset = 'compact' | 'balanced' | 'studio';

export const DEFAULT_QUALITY_PRESET: QualityPreset = 'balanced';

export interface EncodingProfile {
  width: number;
  height: number;
  videoBitrate: number;
  audioBitrate: number;
}

export const ENCODING_PROFILES: Record<
  ResolutionPreset,
  Record<QualityPreset, EncodingProfile>
> = {
  '1080p': {
    compact: { width: 1920, height: 1080, videoBitrate: 2_500_000, audioBitrate: 96_000 },
    balanced: { width: 1920, height: 1080, videoBitrate: 4_000_000, audioBitrate: 128_000 },
    studio: { width: 1920, height: 1080, videoBitrate: 7_500_000, audioBitrate: 160_000 },
  },
  '720p': {
    compact: { width: 1280, height: 720, videoBitrate: 1_500_000, audioBitrate: 96_000 },
    balanced: { width: 1280, height: 720, videoBitrate: 2_500_000, audioBitrate: 128_000 },
    studio: { width: 1280, height: 720, videoBitrate: 4_500_000, audioBitrate: 160_000 },
  },
};

export function getEncodingProfile(
  resolution: ResolutionPreset,
  quality: QualityPreset = DEFAULT_QUALITY_PRESET,
): EncodingProfile {
  return ENCODING_PROFILES[resolution][quality];
}

export interface ResolutionConfig {
  width: number;
  height: number;
  bitrate: number;
}

export const RESOLUTION_PRESETS: Record<ResolutionPreset, ResolutionConfig> = {
  '1080p': { width: 1920, height: 1080, bitrate: 4_000_000 },
  '720p': { width: 1280, height: 720, bitrate: 2_500_000 },
};

export function getResolutionConfig(preset: ResolutionPreset): ResolutionConfig {
  return RESOLUTION_PRESETS[preset];
}

export type GeminiImageModel =
  | 'gemini-nano-banana-3'
  | 'gemini-nano-banana-2.1'
  | 'gemini-3.1-flash-image';

export type PipCorner =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left';

export interface PipBounds {
  /** Pixel coordinates on the stage canvas */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalized 0..1 coordinates on the 16:9 stage */
  normX: number;
  normY: number;
  normWidth: number;
  normHeight: number;
}

export interface BackgroundPlate {
  id: string;
  url: string;
  prompt: string;
  model?: GeminiImageModel;
  source: 'ai' | 'upload';
  createdAt: number;
  image: HTMLImageElement;
}

export interface RecordedTake {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  durationMs: number;
  sizeBytes: number;
  width: number;
  height: number;
}

export type PermissionStateStatus =
  | 'checking'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'no-device'
  | 'busy'
  | 'error';

export interface MediaDeviceSummary {
  deviceId: string;
  label: string;
  kind: 'videoinput' | 'audioinput';
}

export interface AudioCaptureStatus {
  micActive: boolean;
  micMuted: boolean;
  systemAudioActive: boolean;
}

export const DEFAULT_NATURAL_BLEND = 0.75;
export const DEFAULT_DEPTH_BLUR = 0.20;
