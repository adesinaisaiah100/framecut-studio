import type { AspectPreset, CropRect, ResolutionPreset } from '../types/studio';

const STAGE_ASPECT = 16 / 9;

export function getPresetAspectRatio(preset: AspectPreset): number | null {
  switch (preset) {
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case 'custom':
      return null;
  }
}

/**
 * Computes a centered normalized CropRect (0..1 on a 16:9 stage) matching the target aspect ratio.
 */
export function computeCropForAspect(preset: AspectPreset, current?: CropRect): CropRect {
  if (preset === 'custom') {
    return current ?? { x: 0.18, y: 0.08, w: 0.64, h: 0.84 };
  }
  const targetRatio = getPresetAspectRatio(preset) ?? STAGE_ASPECT;
  if (Math.abs(targetRatio - STAGE_ASPECT) < 0.001) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }

  // Since stage is 16:9 (wider than 9:16, 1:1, 4:5), full height fits and width narrows
  if (targetRatio < STAGE_ASPECT) {
    const w = targetRatio / STAGE_ASPECT;
    return { x: (1 - w) * 0.5, y: 0, w, h: 1 };
  }

  const h = STAGE_ASPECT / targetRatio;
  return { x: 0, y: (1 - h) * 0.5, w: 1, h };
}

export function clampCropRect(rect: CropRect, minSize = 0.16): CropRect {
  const w = Math.max(minSize, Math.min(1, rect.w));
  const h = Math.max(minSize, Math.min(1, rect.h));
  const x = Math.max(0, Math.min(1 - w, rect.x));
  const y = Math.max(0, Math.min(1 - h, rect.y));
  return { x, y, w, h };
}

export function getStageDimensions(res: ResolutionPreset): { width: number; height: number } {
  switch (res) {
    case '4k':
      return { width: 2560, height: 1440 };
    case '1080p':
      return { width: 1920, height: 1080 };
    case '720p':
      return { width: 1280, height: 720 };
  }
}

/**
 * Calculates even pixel output dimensions for the cropped recording canvas.
 */
export function getOutputDimensions(
  res: ResolutionPreset,
  crop: CropRect,
): { width: number; height: number } {
  const stage = getStageDimensions(res);
  const rawW = Math.round(stage.width * crop.w);
  const rawH = Math.round(stage.height * crop.h);
  // Ensure even numbers for H.264 / VP9 encoding
  return {
    width: Math.max(256, rawW - (rawW % 2)),
    height: Math.max(256, rawH - (rawH % 2)),
  };
}

export function formatTimecode(seconds: number, fps = 30): string {
  const clamped = Math.max(0, seconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const frames = Math.floor((clamped - Math.floor(clamped)) * fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatDurationShort(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
