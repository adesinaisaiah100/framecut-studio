import { describe, expect, it } from 'vitest';
import { determineMaskPolarity } from './SegmentationEngine';

describe('SegmentationEngine polarity calibration', () => {
  it('resolves explicit foreground and background labels deterministically', () => {
    expect(determineMaskPolarity(['selfie'], 1)).toEqual({
      calibrated: true,
      personMaskIndex: 0,
      invertMask: false,
    });

    expect(determineMaskPolarity(['background', 'person'], 2)).toEqual({
      calibrated: true,
      personMaskIndex: 1,
      invertMask: false,
    });

    expect(determineMaskPolarity(['background'], 1)).toEqual({
      calibrated: true,
      personMaskIndex: 0,
      invertMask: true,
    });
  });

  it('refuses to latch invertMask on a flat/unready frame (dynamic range <= 0.20)', () => {
    const w = 20;
    const h = 20;
    const flatBlack = new Float32Array(w * h).fill(0.05);
    expect(determineMaskPolarity([], 1, flatBlack, w, h).calibrated).toBe(false);

    const lowVariance = new Float32Array(w * h).fill(0.5);
    lowVariance[0] = 0.65; // range = 0.15 <= 0.20
    expect(determineMaskPolarity([], 1, lowVariance, w, h).calibrated).toBe(false);
  });

  it('latches invertMask cleanly once real foreground-vs-background variance is present', () => {
    const w = 20;
    const h = 20;
    const personCenter = new Float32Array(w * h).fill(0.05);
    personCenter[Math.floor(h * 0.6) * w + Math.floor(w * 0.5)] = 0.95;
    expect(determineMaskPolarity([], 1, personCenter, w, h)).toEqual({
      calibrated: true,
      personMaskIndex: 0,
      invertMask: false,
    });

    const invertedMask = new Float32Array(w * h).fill(0.95);
    invertedMask[Math.floor(h * 0.6) * w + Math.floor(w * 0.5)] = 0.05;
    expect(determineMaskPolarity([], 1, invertedMask, w, h)).toEqual({
      calibrated: true,
      personMaskIndex: 0,
      invertMask: true,
    });
  });
});
