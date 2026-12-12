import { describe, expect, it } from 'vitest';
import {
  clampCropRect,
  computeCropForAspect,
  formatBytes,
  formatTimecode,
  getOutputDimensions,
} from './framing';

describe('framing utilities', () => {
  it('computes centered 9:16 portrait crop inside a 16:9 stage', () => {
    const crop = computeCropForAspect('9:16');
    expect(crop.h).toBe(1);
    expect(crop.y).toBe(0);
    expect(crop.w).toBeCloseTo((9 / 16) / (16 / 9), 4);
    expect(crop.x).toBeCloseTo((1 - crop.w) / 2, 4);
  });

  it('produces even pixel dimensions for H.264 compatibility', () => {
    const crop = computeCropForAspect('9:16');
    const dims = getOutputDimensions('1080p', crop);
    expect(dims.width % 2).toBe(0);
    expect(dims.height % 2).toBe(0);
    expect(dims.height).toBe(1080);
    expect(dims.width).toBeGreaterThan(600);
  });

  it('clamps crop rectangles within 0..1 bounds', () => {
    const clamped = clampCropRect({ x: 0.9, y: -0.2, w: 0.5, h: 0.4 });
    expect(clamped.x).toBeCloseTo(0.5, 4);
    expect(clamped.y).toBe(0);
    expect(clamped.w).toBe(0.5);
    expect(clamped.h).toBe(0.4);
  });

  it('formats broadcast timecodes and byte sizes cleanly', () => {
    expect(formatTimecode(65.5, 30)).toBe('00:01:05:15');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});
