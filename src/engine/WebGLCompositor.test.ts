import { describe, expect, it } from 'vitest';
import {
  computeCoverUvTransform,
  computePipBounds,
  deriveBlendParams,
} from './WebGLCompositor';

describe('WebGLCompositor geometry & blend math', () => {
  it('computes object-fit: cover UV transforms without aspect distortion', () => {
    // 4:3 webcam onto 16:9 stage -> crops vertical edges cleanly
    const cam43 = computeCoverUvTransform(640, 480, 1920, 1080);
    expect(cam43.scale[0]).toBe(1);
    expect(cam43.scale[1]).toBeCloseTo(0.75, 4);
    expect(cam43.offset[0]).toBe(0);
    expect(cam43.offset[1]).toBeCloseTo(0.125, 4);

    // 1:1 square image onto 16:9 stage -> crops top/bottom evenly
    const square = computeCoverUvTransform(1024, 1024, 1920, 1080);
    expect(square.scale[0]).toBe(1);
    expect(square.scale[1]).toBeCloseTo(9 / 16, 4);
    expect(square.offset[1]).toBeCloseTo((1 - 9 / 16) / 2, 4);

    // Ultrawide 21:9 (2520x1080) onto 16:9 (1920x1080) -> crops left/right evenly
    const wide = computeCoverUvTransform(2560, 1080, 1920, 1080);
    expect(wide.scale[0]).toBeCloseTo(0.75, 4);
    expect(wide.scale[1]).toBe(1);
    expect(wide.offset[0]).toBeCloseTo(0.125, 4);
    expect(wide.offset[1]).toBe(0);
  });

  it('computes corner-locked PiP bounds for Screen + Cam', () => {
    const br = computePipBounds('bottom-right', 1920, 1080);
    const tl = computePipBounds('top-left', 1920, 1080);
    expect(br.normX).toBeGreaterThan(0.5);
    expect(br.normY).toBeGreaterThan(0.5);
    expect(tl.normX).toBeLessThan(0.1);
    expect(tl.normY).toBeLessThan(0.1);
    expect(br.width).toBeCloseTo(br.height * (16 / 9), -1);
  });

  it('maps unified naturalBlend smoothly, clamps out-of-range values, and disables filmGrain', () => {
    const low = deriveBlendParams(-0.5);
    expect(low.lightWrap).toBe(0);
    expect(low.colorMatch).toBe(0);
    expect(low.spillSuppression).toBe(0);
    expect(low.filmGrain).toBe(0);

    const def = deriveBlendParams(0.75);
    expect(def.lightWrap).toBeCloseTo(0.6375, 4);
    expect(def.colorMatch).toBeCloseTo(0.57, 4);
    expect(def.spillSuppression).toBeCloseTo(0.69, 4);
    expect(def.filmGrain).toBe(0);

    for (const blend of [-1, 0, 0.25, 0.5, 0.75, 1, 1.5]) {
      expect(deriveBlendParams(blend).filmGrain).toBe(0);
    }
  });
});
