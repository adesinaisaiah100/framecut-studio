import type {
  BackgroundMode,
  PipBounds,
  PipCorner,
} from '../types/studio';
import {
  DEFAULT_DEPTH_BLUR,
  DEFAULT_NATURAL_BLEND,
} from '../types/studio';

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Pass 1: Motion-adaptive Temporal EMA + Joint Bilateral Guided Matte Refinement.
 * Supports object-fit: cover UV scaling so foreground + raw mask align across any aspect ratio.
 */
const MASK_REFINE_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_rawMaskTex;
uniform sampler2D u_prevMaskTex;
uniform vec2 u_texelSize;
uniform vec2 u_fgUvScale;
uniform vec2 u_fgUvOffset;
uniform float u_temporalSmooth;
uniform float u_edgeFeather;
uniform float u_threshold;
uniform int u_mirror;
uniform int u_hasPrev;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 alignedUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec2 uv = alignedUv * u_fgUvScale + u_fgUvOffset;
  vec2 uvMin = u_fgUvOffset + vec2(0.001);
  vec2 uvMax = u_fgUvOffset + u_fgUvScale - vec2(0.001);
  vec2 prevUv = v_uv;

  vec3 centerFg = texture(u_fgTex, clamp(uv, uvMin, uvMax)).rgb;
  float centerLuma = luma(centerFg);

  // Joint bilateral filter guided by foreground luminance edges
  float radius = mix(1.0, 3.8, u_edgeFeather);
  float sigmaColor = mix(0.09, 0.22, u_edgeFeather);
  vec2 stepUv = u_texelSize * u_fgUvScale * radius;
  float sumW = 0.0;
  float sumM = 0.0;

  for (int x = -2; x <= 2; x++) {
    for (int y = -2; y <= 2; y++) {
      vec2 offset = vec2(float(x), float(y)) * stepUv;
      vec2 sUv = clamp(uv + offset, uvMin, uvMax);
      float sampleMask = texture(u_rawMaskTex, sUv).r;
      float sampleLuma = luma(texture(u_fgTex, sUv).rgb);
      float spatialW = exp(-float(x * x + y * y) / 4.5);
      float colorDiff = sampleLuma - centerLuma;
      float rangeW = exp(-(colorDiff * colorDiff) / (2.0 * sigmaColor * sigmaColor));
      float w = spatialW * rangeW;
      sumM += sampleMask * w;
      sumW += w;
    }
  }

  float refined = sumW > 0.0001 ? sumM / sumW : texture(u_rawMaskTex, clamp(uv, uvMin, uvMax)).r;

  // Soft S-curve around matte threshold with configurable feather bandwidth
  float band = mix(0.06, 0.28, u_edgeFeather);
  float lo = clamp(u_threshold - band, 0.01, 0.92);
  float hi = clamp(u_threshold + band, lo + 0.04, 0.99);
  float shaped = smoothstep(lo, hi, refined);

  // Motion-adaptive temporal smoothing (reduces jitter on still edges without ghosting fast motion)
  float finalAlpha = shaped;
  if (u_hasPrev == 1) {
    float prev = texture(u_prevMaskTex, prevUv).r;
    float motion = abs(shaped - prev);
    float adapt = clamp(1.0 - u_temporalSmooth * 0.86 + motion * 0.95, 0.12, 1.0);
    finalAlpha = mix(prev, shaped, adapt);
  }

  outColor = vec4(finalAlpha, refined, 0.0, 1.0);
}
`;

/**
 * Pass 2 & 3: Separable optical bokeh blur for virtual background depth-of-field
 * AND dedicated soft Light Wrap halo generation.
 * Includes u_mirror and cover UV parity to match foreground geometry exactly.
 */
const BLUR_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_dir;
uniform float u_radius;
uniform int u_flipY;
uniform int u_mirror;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;

void main() {
  vec2 alignedUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, u_flipY == 1 ? 1.0 - v_uv.y : v_uv.y);
  vec2 uvMin = u_uvOffset + vec2(0.001);
  vec2 uvMax = u_uvOffset + u_uvScale - vec2(0.001);
  vec2 baseUv = clamp(alignedUv * u_uvScale + u_uvOffset, uvMin, uvMax);

  if (u_radius <= 0.001) {
    outColor = texture(u_tex, baseUv);
    return;
  }

  // 9-tap optical kernel with subtle highlight weight for creamy lens bokeh
  float weights[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(u_tex, baseUv) * weights[0];
  float totalW = weights[0];
  vec2 scaledDir = u_dir * u_uvScale;

  for (int i = 1; i < 5; i++) {
    vec2 off = scaledDir * float(i) * u_radius;
    vec4 s1 = texture(u_tex, clamp(baseUv + off, uvMin, uvMax));
    vec4 s2 = texture(u_tex, clamp(baseUv - off, uvMin, uvMax));
    float w1 = weights[i] * (1.0 + dot(s1.rgb, vec3(0.25)) * 0.25);
    float w2 = weights[i] * (1.0 + dot(s2.rgb, vec3(0.25)) * 0.25);
    acc += s1 * w1 + s2 * w2;
    totalW += w1 + w2;
  }

  outColor = acc / totalW;
}
`;

/**
 * Pass 4: Natural Cinema Composite & Relighting Pass.
 * Samples full-res u_bgSharpTex for crisp AI/image detail at Depth Blur = 0,
 * and half-res u_bgHaloTex for both progressive Depth Blur and wide Hollywood Light Wrap.
 */
const COMPOSITE_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_bgSharpTex;
uniform sampler2D u_bgHaloTex;
uniform sampler2D u_maskTex;

uniform vec2 u_texelSize;
uniform vec2 u_fgUvScale;
uniform vec2 u_fgUvOffset;
uniform vec2 u_bgUvScale;
uniform vec2 u_bgUvOffset;
uniform int u_mirror;
uniform int u_bgMode; // 0=off(raw cover), 1=blur camera, 2=sharp/bokeh plate

uniform float u_bgBokeh;
uniform float u_lightWrap;
uniform float u_colorMatch;
uniform float u_spillSuppression;
uniform float u_filmGrain;
uniform float u_time;

uniform vec3 u_bgAmbient;
uniform float u_bgLuma;
uniform vec3 u_fgRoomColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 screenBlend(vec3 base, vec3 blend) {
  return 1.0 - (1.0 - base) * (1.0 - blend);
}

void main() {
  vec2 alignedFgUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec2 fgUv = clamp(alignedFgUv * u_fgUvScale + u_fgUvOffset, u_fgUvOffset + vec2(0.0005), u_fgUvOffset + u_fgUvScale - vec2(0.0005));
  vec3 fgRaw = texture(u_fgTex, fgUv).rgb;

  if (u_bgMode == 0) {
    outColor = vec4(clamp(fgRaw, 0.0, 1.0), 1.0);
    return;
  }

  vec2 bgSharpUv = clamp(
    vec2(v_uv.x, 1.0 - v_uv.y) * u_bgUvScale + u_bgUvOffset,
    u_bgUvOffset + vec2(0.0005),
    u_bgUvOffset + u_bgUvScale - vec2(0.0005)
  );

  vec3 haloCenter = texture(u_bgHaloTex, v_uv).rgb;
  vec3 bg = haloCenter;
  if (u_bgMode == 2) {
    vec3 sharpBg = texture(u_bgSharpTex, bgSharpUv).rgb;
    float bokehMix = smoothstep(0.0, 0.22, u_bgBokeh);
    bg = mix(sharpBg, haloCenter, bokehMix);
  }

  float alpha = texture(u_maskTex, v_uv).r;

  // Compute blurred matte around current pixel to detect subject rim for Light Wrap
  float rimAccum = 0.0;
  float rimSamples = 0.0;
  float wrapSpread = mix(3.0, 14.0, u_lightWrap);
  for (int x = -2; x <= 2; x++) {
    for (int y = -2; y <= 2; y++) {
      vec2 off = vec2(float(x), float(y)) * u_texelSize * wrapSpread;
      rimAccum += texture(u_maskTex, clamp(v_uv + off, vec2(0.001), vec2(0.999))).r;
      rimSamples += 1.0;
    }
  }
  float blurredAlpha = rimAccum / rimSamples;

  // 1. Edge Spill Suppression with strict [0, 1] channel clamping
  vec3 fg = clamp(fgRaw, 0.0, 1.0);
  float edgeBand = smoothstep(0.03, 0.35, alpha) * (1.0 - smoothstep(0.55, 0.96, alpha));
  if (u_spillSuppression > 0.01 && edgeBand > 0.001) {
    float fgL = luma(fg);
    vec3 neutralized = mix(fg, vec3(fgL), 0.32 * u_spillSuppression);
    vec3 decontaminated = clamp(
      (fg - u_fgRoomColor * (1.0 - alpha) * 0.38 * u_spillSuppression) /
      max(0.35, 1.0 - (1.0 - alpha) * 0.38 * u_spillSuppression),
      0.0,
      1.0
    );
    vec3 edgeClean = clamp(mix(neutralized, decontaminated, 0.65), 0.0, 1.0);
    fg = clamp(mix(fg, edgeClean, edgeBand * u_spillSuppression), 0.0, 1.0);
  }

  // 2. Ambient Color & Exposure Harmonization (skin-preserving relighting + shadow fill)
  if (u_colorMatch > 0.01) {
    float fgL = luma(fg);
    float shadowWeight = clamp(1.15 - fgL * 0.72, 0.25, 1.0);
    vec3 ambientNorm = u_bgAmbient / max(0.22, luma(u_bgAmbient));
    ambientNorm = clamp(ambientNorm, vec3(0.76), vec3(1.28));

    vec3 colorMatched = fg * mix(vec3(1.0), ambientNorm, u_colorMatch * 0.42 * shadowWeight);
    vec3 ambientFill = u_bgAmbient * 0.14 * u_colorMatch * (1.0 - fgL) * (1.0 - fgL);
    colorMatched += ambientFill;

    float targetExp = clamp((u_bgLuma - 0.45) * 0.36 * u_colorMatch, -0.18, 0.18);
    colorMatched *= pow(2.0, targetExp);

    fg = clamp(colorMatched, 0.0, 1.0);
  }

  // 3. Hollywood Light Wrap: samples soft u_bgHaloTex across silhouette edge
  if (u_lightWrap > 0.01) {
    vec3 bgHalo = (
      texture(u_bgHaloTex, clamp(v_uv + vec2(u_texelSize.x * 10.0, 0.0), 0.001, 0.999)).rgb +
      texture(u_bgHaloTex, clamp(v_uv - vec2(u_texelSize.x * 10.0, 0.0), 0.001, 0.999)).rgb +
      texture(u_bgHaloTex, clamp(v_uv + vec2(0.0, u_texelSize.y * 10.0), 0.001, 0.999)).rgb +
      texture(u_bgHaloTex, clamp(v_uv - vec2(0.0, u_texelSize.y * 10.0), 0.001, 0.999)).rgb +
      haloCenter
    ) * 0.2;

    float innerRim = clamp((1.0 - blurredAlpha) * alpha * 2.4, 0.0, 1.0);
    float wrapStrength = innerRim * u_lightWrap * 0.72 * (0.45 + luma(bgHalo) * 0.95);
    vec3 wrapped = clamp(screenBlend(fg, clamp(bgHalo * 0.85, 0.0, 1.0)), 0.0, 1.0);
    fg = clamp(mix(fg, wrapped, clamp(wrapStrength, 0.0, 0.78)), 0.0, 1.0);
  }

  // Composite subject over virtual background
  vec3 comp = clamp(mix(bg, fg, alpha), 0.0, 1.0);

  // 4. Unified Optical Sensor Grain across foreground and background
  if (u_filmGrain > 0.005) {
    float n = hash12(gl_FragCoord.xy + fract(u_time * 37.13) * 500.0) - 0.5;
    float grainAmt = u_filmGrain * 0.042;
    comp = clamp(comp + vec3(n * grainAmt), 0.0, 1.0);
  }

  // Subtle cohesive studio vignette
  vec2 centered = v_uv - 0.5;
  float vig = 1.0 - dot(centered, centered) * 0.14;
  comp = clamp(comp * vig, 0.0, 1.0);

  outColor = vec4(comp, 1.0);
}
`;

/**
 * Pass 5: Transparent Cutout Alpha Output for Screen + Cam mode when Background is Off.
 */
const CUTOUT_ALPHA_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_maskTex;
uniform vec2 u_fgUvScale;
uniform vec2 u_fgUvOffset;
uniform int u_mirror;
uniform float u_spillSuppression;
uniform vec3 u_fgRoomColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 alignedFgUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec2 fgUv = clamp(alignedFgUv * u_fgUvScale + u_fgUvOffset, u_fgUvOffset + vec2(0.0005), u_fgUvOffset + u_fgUvScale - vec2(0.0005));
  vec3 fg = clamp(texture(u_fgTex, fgUv).rgb, 0.0, 1.0);
  float alpha = texture(u_maskTex, v_uv).r;

  float edgeBand = smoothstep(0.04, 0.35, alpha) * (1.0 - smoothstep(0.6, 0.95, alpha));
  if (u_spillSuppression > 0.01 && edgeBand > 0.001) {
    float fgL = luma(fg);
    vec3 neutralized = mix(fg, vec3(fgL), 0.3 * u_spillSuppression);
    vec3 decontaminated = clamp(
      (fg - u_fgRoomColor * (1.0 - alpha) * 0.36 * u_spillSuppression) /
      max(0.35, 1.0 - (1.0 - alpha) * 0.36 * u_spillSuppression),
      0.0,
      1.0
    );
    vec3 edgeClean = clamp(mix(neutralized, decontaminated, 0.65), 0.0, 1.0);
    fg = clamp(mix(fg, edgeClean, edgeBand * u_spillSuppression), 0.0, 1.0);
  }

  outColor = vec4(clamp(fg, 0.0, 1.0), alpha);
}
`;

export interface CameraCompositeOptions {
  fgSource: HTMLVideoElement | HTMLCanvasElement | null;
  bgMode: BackgroundMode;
  bgMedia?: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null;
  maskData?: Uint8Array | null;
  maskWidth?: number;
  maskHeight?: number;
  naturalBlend?: number;
  depthBlur?: number;
  mirror?: boolean;
  timeSec?: number;
}

export interface ScreenCompositeOptions {
  screenSource: HTMLVideoElement | HTMLCanvasElement | null;
  backdropColor?: string;
}

export interface ScreenCamCompositeOptions extends CameraCompositeOptions {
  screenSource: HTMLVideoElement | HTMLCanvasElement | null;
  pipCorner: PipCorner;
  mirrorMask?: boolean;
  backdropColor?: string;
}

interface CachedProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface AmbientSample {
  r: number;
  g: number;
  b: number;
  luma: number;
}

interface DerivedBlendParams {
  lightWrap: number;
  colorMatch: number;
  edgeFeather: number;
  spillSuppression: number;
  temporalSmooth: number;
  filmGrain: number;
  maskThreshold: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function deriveBlendParams(naturalBlend: number): DerivedBlendParams {
  const nb = clamp01(naturalBlend);
  return {
    lightWrap: nb * 0.85,
    colorMatch: nb * 0.76,
    edgeFeather: 0.36 + nb * 0.20,
    spillSuppression: nb * 0.92,
    temporalSmooth: 0.58,
    filmGrain: nb * 0.22,
    maskThreshold: 0.46,
  };
}

export function computeCoverUvTransform(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { scale: [number, number]; offset: [number, number] } {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { scale: [1, 1], offset: [0, 0] };
  }
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;
  if (Math.abs(srcAspect - dstAspect) < 0.0005) {
    return { scale: [1, 1], offset: [0, 0] };
  }
  if (srcAspect > dstAspect) {
    const sx = dstAspect / srcAspect;
    return { scale: [sx, 1], offset: [(1 - sx) * 0.5, 0] };
  }
  const sy = srcAspect / dstAspect;
  return { scale: [1, sy], offset: [0, (1 - sy) * 0.5] };
}

export function computePipBounds(
  corner: PipCorner,
  stageWidth: number,
  stageHeight: number,
): PipBounds {
  const normWidth = 0.26;
  const normHeight = 0.26;
  const marginX = 0.025;
  const marginY = 0.035;

  const isRight = corner === 'bottom-right' || corner === 'top-right';
  const isBottom = corner === 'bottom-right' || corner === 'bottom-left';

  const normX = isRight ? 1 - marginX - normWidth : marginX;
  const normY = isBottom ? 1 - marginY - normHeight : marginY;

  return {
    x: Math.round(normX * stageWidth),
    y: Math.round(normY * stageHeight),
    width: Math.round(normWidth * stageWidth),
    height: Math.round(normHeight * stageHeight),
    normX,
    normY,
    normWidth,
    normHeight,
  };
}

function getMediaSize(
  src: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null | undefined,
): { width: number; height: number; ready: boolean } {
  if (!src) return { width: 0, height: 0, ready: false };
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
    const ready = src.readyState >= 2 && src.videoWidth > 0 && src.videoHeight > 0;
    return { width: src.videoWidth, height: src.videoHeight, ready };
  }
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    const ready = src.complete && src.naturalWidth > 0 && src.naturalHeight > 0;
    return { width: src.naturalWidth, height: src.naturalHeight, ready };
  }
  const ready = src.width > 0 && src.height > 0;
  return { width: src.width, height: src.height, ready };
}

/**
 * Multi-pass WebGL2 compositor with cached uniform locations, aspect-safe object-fit: cover UVs,
 * full-res sharp background plates + dedicated soft Light Wrap halo, spill clamping, and Screen+Cam PiP.
 */
export class WebGLCompositor {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private width = 1920;
  private height = 1080;

  private quadVao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private maskProg: CachedProgram | null = null;
  private blurProg: CachedProgram | null = null;
  private compProg: CachedProgram | null = null;
  private cutoutProg: CachedProgram | null = null;

  private fgTex: WebGLTexture | null = null;
  private bgTex: WebGLTexture | null = null;
  private rawMaskTex: WebGLTexture | null = null;

  private maskFboA: WebGLFramebuffer | null = null;
  private maskTexA: WebGLTexture | null = null;
  private maskFboB: WebGLFramebuffer | null = null;
  private maskTexB: WebGLTexture | null = null;
  private maskPing = 0;
  private hasPrevMask = false;

  private blurFboA: WebGLFramebuffer | null = null;
  private blurTexA: WebGLTexture | null = null;
  private blurFboB: WebGLFramebuffer | null = null;
  private blurTexB: WebGLTexture | null = null;

  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D | null;
  private ambientSample: AmbientSample = { r: 0.5, g: 0.48, b: 0.45, luma: 0.48 };
  private fgRoomColor: [number, number, number] = [0.65, 0.67, 0.68];
  private lastSampledBg: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null = null;
  private frameCount = 0;

  private lastModeKey = '';
  private lastFgSource: HTMLVideoElement | HTMLCanvasElement | null = null;
  private lastUploadedBgImg: HTMLImageElement | null = null;

  constructor(width = 1920, height = 1080) {
    this.width = width;
    this.height = height;

    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = width;
    this.glCanvas.height = height;

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 16;
    this.sampleCanvas.height = 9;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });

    this.initWebGL();
  }

  public get isWebGL2(): boolean {
    return this.gl !== null;
  }

  public get stageWidth(): number {
    return this.width;
  }

  public get stageHeight(): number {
    return this.height;
  }

  public getPipBounds(corner: PipCorner): PipBounds {
    return computePipBounds(corner, this.width, this.height);
  }

  public resetTemporalMask(): void {
    this.hasPrevMask = false;
    this.maskPing = 0;
  }

  public resize(width: number, height: number): void {
    if (this.width === width && this.height === height) return;
    this.width = width;
    this.height = height;
    this.glCanvas.width = width;
    this.glCanvas.height = height;
    if (this.gl) {
      this.allocateRenderTargets(this.gl);
    }
  }

  /**
   * Renders full-stage Camera mode:
   * - bgMode === 'off': fast aspect-safe object-fit: cover passthrough
   * - bgMode === 'blur' | 'ai' | 'image': full 4-pass WebGL2 matting & natural relighting
   */
  public renderCameraFrame(
    opts: CameraCompositeOptions,
    previewCanvas: HTMLCanvasElement,
    recordCanvas?: HTMLCanvasElement | null,
  ): void {
    this.syncTransitionState('camera', opts.bgMode, opts.fgSource);
    this.ensureCanvasSize(previewCanvas, this.width, this.height);

    const fgMeta = getMediaSize(opts.fgSource);
    if (!opts.fgSource || !fgMeta.ready) {
      this.fillBackdrop(previewCanvas, '#111114');
      if (recordCanvas && recordCanvas !== previewCanvas) {
        this.ensureCanvasSize(recordCanvas, this.width, this.height);
        this.fillBackdrop(recordCanvas, '#111114');
      }
      return;
    }

    if (this.gl) {
      this.renderWebGLComposite(opts, false, Boolean(opts.mirror));
      this.blitCanvas(this.glCanvas, previewCanvas);
    } else {
      this.render2dCover(opts.fgSource, previewCanvas, Boolean(opts.mirror));
    }

    if (recordCanvas && recordCanvas !== previewCanvas) {
      this.ensureCanvasSize(recordCanvas, this.width, this.height);
      this.blitCanvas(previewCanvas, recordCanvas);
    }
  }

  /**
   * Renders full-stage Screen Share mode with crisp object-fit: contain over #09090B.
   */
  public renderScreenFrame(
    opts: ScreenCompositeOptions,
    previewCanvas: HTMLCanvasElement,
    recordCanvas?: HTMLCanvasElement | null,
  ): void {
    this.syncTransitionState('screen', 'off', null);
    this.ensureCanvasSize(previewCanvas, this.width, this.height);

    const ctx = previewCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = opts.backdropColor ?? '#09090B';
      ctx.fillRect(0, 0, this.width, this.height);
      const screenMeta = getMediaSize(opts.screenSource);
      if (opts.screenSource && screenMeta.ready) {
        this.drawContain(ctx, opts.screenSource, this.width, this.height);
      }
    }

    if (recordCanvas && recordCanvas !== previewCanvas) {
      this.ensureCanvasSize(recordCanvas, this.width, this.height);
      this.blitCanvas(previewCanvas, recordCanvas);
    }
  }

  /**
   * Renders full-stage Screen Share with corner-locked Presenter PiP overlay:
   * - bgMode === 'off': transparent WebGL2 cutout (CUTOUT_ALPHA_FRAG) with soft drop shadow
   * - bgMode === 'blur' | 'ai' | 'image': blended rounded-squircle presenter card with hairline rim
   */
  public renderScreenCamFrame(
    opts: ScreenCamCompositeOptions,
    previewCanvas: HTMLCanvasElement,
    recordCanvas?: HTMLCanvasElement | null,
  ): void {
    this.syncTransitionState('screen-cam', opts.bgMode, opts.fgSource);
    this.ensureCanvasSize(previewCanvas, this.width, this.height);

    const ctx = previewCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = opts.backdropColor ?? '#09090B';
      ctx.fillRect(0, 0, this.width, this.height);
      const screenMeta = getMediaSize(opts.screenSource);
      if (opts.screenSource && screenMeta.ready) {
        this.drawContain(ctx, opts.screenSource, this.width, this.height);
      }

      const fgMeta = getMediaSize(opts.fgSource);
      if (opts.fgSource && fgMeta.ready) {
        const pip = this.getPipBounds(opts.pipCorner);
        const mirrorBubble = Boolean(opts.mirrorMask ?? opts.mirror);
        const hasMask = Boolean(opts.maskData && opts.maskWidth && opts.maskHeight);
        const useTransparentCutout = opts.bgMode === 'off' && hasMask && this.gl !== null;

        if (this.gl) {
          this.renderWebGLComposite(opts, useTransparentCutout, mirrorBubble);
        }

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
        ctx.shadowBlur = useTransparentCutout ? 24 : 30;
        ctx.shadowOffsetY = 8;

        if (useTransparentCutout) {
          ctx.drawImage(
            this.glCanvas,
            0,
            0,
            this.width,
            this.height,
            pip.x,
            pip.y,
            pip.width,
            pip.height,
          );
          ctx.restore();
        } else {
          const radius = Math.round(pip.height * 0.085);
          ctx.beginPath();
          ctx.roundRect(pip.x, pip.y, pip.width, pip.height, radius);
          ctx.closePath();
          ctx.clip();

          if (this.gl) {
            ctx.drawImage(
              this.glCanvas,
              0,
              0,
              this.width,
              this.height,
              pip.x,
              pip.y,
              pip.width,
              pip.height,
            );
          } else {
            this.drawCoverInRect(ctx, opts.fgSource, pip.x, pip.y, pip.width, pip.height, mirrorBubble);
          }
          ctx.restore();

          ctx.save();
          ctx.beginPath();
          ctx.roundRect(pip.x + 1, pip.y + 1, pip.width - 2, pip.height - 2, radius);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (recordCanvas && recordCanvas !== previewCanvas) {
      this.ensureCanvasSize(recordCanvas, this.width, this.height);
      this.blitCanvas(previewCanvas, recordCanvas);
    }
  }

  private syncTransitionState(
    mode: string,
    bgMode: BackgroundMode,
    fgSource: HTMLVideoElement | HTMLCanvasElement | null,
  ): void {
    const modeKey = `${mode}:${bgMode}`;
    if (modeKey !== this.lastModeKey || fgSource !== this.lastFgSource) {
      this.resetTemporalMask();
      this.lastModeKey = modeKey;
      this.lastFgSource = fgSource;
    }
  }

  private initWebGL(): void {
    const gl = this.glCanvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      console.warn('[WebGLCompositor] WebGL2 unavailable; using 2D fallback.');
      return;
    }
    this.gl = gl;

    this.maskProg = this.createProgram(gl, VERT_SRC, MASK_REFINE_FRAG);
    this.blurProg = this.createProgram(gl, VERT_SRC, BLUR_FRAG);
    this.compProg = this.createProgram(gl, VERT_SRC, COMPOSITE_FRAG);
    this.cutoutProg = this.createProgram(gl, VERT_SRC, CUTOUT_ALPHA_FRAG);

    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    this.quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.fgTex = this.createTexture(gl);
    this.bgTex = this.createTexture(gl);
    this.rawMaskTex = this.createTexture(gl);
    this.allocateRenderTargets(gl);
  }

  private createShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error('Failed to create WebGL shader');
    }
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed: ${log}`);
    }
    return shader;
  }

  private createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): CachedProgram {
    const vs = this.createShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = this.createShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error('Failed to create WebGL program');
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'a_pos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error(`Program link failed: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    // Cache every active uniform location once at program compilation time
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const activeCount = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < activeCount; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (info) {
        uniforms[info.name] = gl.getUniformLocation(prog, info.name);
      }
    }

    return { program: prog, uniforms };
  }

  private createTexture(gl: WebGL2RenderingContext): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  private createFboTarget(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
  ): { fbo: WebGLFramebuffer; tex: WebGLTexture } {
    const tex = this.createTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex };
  }

  private allocateRenderTargets(gl: WebGL2RenderingContext): void {
    [this.maskFboA, this.maskFboB, this.blurFboA, this.blurFboB].forEach((f) => f && gl.deleteFramebuffer(f));
    [this.maskTexA, this.maskTexB, this.blurTexA, this.blurTexB].forEach((t) => t && gl.deleteTexture(t));

    const halfW = Math.max(320, Math.round(this.width * 0.5));
    const halfH = Math.max(180, Math.round(this.height * 0.5));

    const mA = this.createFboTarget(gl, halfW, halfH);
    const mB = this.createFboTarget(gl, halfW, halfH);
    this.maskFboA = mA.fbo;
    this.maskTexA = mA.tex;
    this.maskFboB = mB.fbo;
    this.maskTexB = mB.tex;

    const bA = this.createFboTarget(gl, halfW, halfH);
    const bB = this.createFboTarget(gl, halfW, halfH);
    this.blurFboA = bA.fbo;
    this.blurTexA = bA.tex;
    this.blurFboB = bB.fbo;
    this.blurTexB = bB.tex;
    this.resetTemporalMask();
  }

  private updateLightSamples(
    opts: CameraCompositeOptions,
    activeBgMode: 'off' | 'blur' | 'plate',
  ): void {
    if (activeBgMode === 'off') return;
    this.frameCount++;

    // Sample static plate backgrounds only when the media element changes
    if (activeBgMode === 'plate' && opts.bgMedia && opts.bgMedia !== this.lastSampledBg) {
      this.sampleAmbientFromMedia(opts.bgMedia);
      this.lastSampledBg = opts.bgMedia;
    }

    // Throttle live video sampling to avoid frequent main-thread readbacks
    if (this.frameCount % 24 === 1) {
      if (activeBgMode === 'blur' && opts.fgSource) {
        this.sampleAmbientFromMedia(opts.fgSource);
      }
      if (opts.fgSource) {
        this.sampleFgRoomCorners(opts.fgSource);
      }
    }
  }

  private sampleAmbientFromMedia(
    source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  ): void {
    const ctx = this.sampleCtx;
    if (!ctx) return;
    try {
      ctx.drawImage(source, 0, 0, 16, 9);
      const data = ctx.getImageData(0, 0, 16, 9).data;
      let r = 0;
      let g = 0;
      let b = 0;
      const count = 16 * 9;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
      r /= count * 255;
      g /= count * 255;
      b /= count * 255;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      this.ambientSample = { r, g, b, luma };
    } catch {
      // Ignore unready or tainted media
    }
  }

  private sampleFgRoomCorners(fgSource: HTMLVideoElement | HTMLCanvasElement): void {
    const ctx = this.sampleCtx;
    if (!ctx) return;
    try {
      ctx.drawImage(fgSource, 0, 0, 16, 9);
      const d = ctx.getImageData(0, 0, 16, 9).data;
      const corners = [0, 1, 14, 15, 16, 31];
      let r = 0;
      let g = 0;
      let b = 0;
      for (const idx of corners) {
        r += d[idx * 4];
        g += d[idx * 4 + 1];
        b += d[idx * 4 + 2];
      }
      const n = corners.length * 255;
      this.fgRoomColor = [r / n, g / n, b / n];
    } catch {
      // Ignore unready video frames
    }
  }

  private renderWebGLComposite(
    opts: CameraCompositeOptions,
    transparentCutout: boolean,
    mirror: boolean,
  ): void {
    const gl = this.gl;
    if (!gl || !opts.fgSource) return;

    const fgMeta = getMediaSize(opts.fgSource);
    const fgUv = computeCoverUvTransform(fgMeta.width, fgMeta.height, this.width, this.height);

    const bgMediaMeta = getMediaSize(opts.bgMedia);
    const isPlateBg =
      (opts.bgMode === 'ai' || opts.bgMode === 'image') &&
      Boolean(opts.bgMedia) &&
      bgMediaMeta.ready;

    const hasMask = Boolean(opts.maskData && opts.maskWidth && opts.maskHeight);
    const activeBgMode: 'off' | 'blur' | 'plate' = !hasMask
      ? 'off'
      : opts.bgMode === 'blur'
        ? 'blur'
        : isPlateBg
          ? 'plate'
          : 'off';

    this.updateLightSamples(opts, activeBgMode);

    const naturalBlend = opts.naturalBlend ?? DEFAULT_NATURAL_BLEND;
    const depthBlur = clamp01(opts.depthBlur ?? DEFAULT_DEPTH_BLUR);
    const blend = deriveBlendParams(naturalBlend);
    const mirrorInt = mirror ? 1 : 0;

    // Upload foreground video/canvas texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.fgSource);

    // Fast raw passthrough when no mask/virtual background is active
    if (!transparentCutout && activeBgMode === 'off') {
      const comp = this.compProg!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(comp.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
      gl.uniform1i(comp.uniforms['u_fgTex'], 0);
      gl.uniform2f(comp.uniforms['u_fgUvScale'], fgUv.scale[0], fgUv.scale[1]);
      gl.uniform2f(comp.uniforms['u_fgUvOffset'], fgUv.offset[0], fgUv.offset[1]);
      gl.uniform1i(comp.uniforms['u_mirror'], mirrorInt);
      gl.uniform1i(comp.uniforms['u_bgMode'], 0);

      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return;
    }

    // Upload raw segmentation mask texture (R8)
    if (hasMask && opts.maskData && opts.maskWidth && opts.maskHeight) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        opts.maskWidth,
        opts.maskHeight,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        opts.maskData,
      );
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }

    const halfW = Math.max(320, Math.round(this.width * 0.5));
    const halfH = Math.max(180, Math.round(this.height * 0.5));

    // Pass 1: Temporal EMA + Joint Bilateral Matte Refinement
    const prevMaskTex = this.maskPing === 0 ? this.maskTexA! : this.maskTexB!;
    const nextMaskFbo = this.maskPing === 0 ? this.maskFboB! : this.maskFboA!;
    const nextMaskTex = this.maskPing === 0 ? this.maskTexB! : this.maskTexA!;

    if (hasMask) {
      const maskProg = this.maskProg!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, nextMaskFbo);
      gl.viewport(0, 0, halfW, halfH);
      gl.useProgram(maskProg.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
      gl.uniform1i(maskProg.uniforms['u_fgTex'], 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
      gl.uniform1i(maskProg.uniforms['u_rawMaskTex'], 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, prevMaskTex);
      gl.uniform1i(maskProg.uniforms['u_prevMaskTex'], 2);

      gl.uniform2f(maskProg.uniforms['u_texelSize'], 1 / halfW, 1 / halfH);
      gl.uniform2f(maskProg.uniforms['u_fgUvScale'], fgUv.scale[0], fgUv.scale[1]);
      gl.uniform2f(maskProg.uniforms['u_fgUvOffset'], fgUv.offset[0], fgUv.offset[1]);
      gl.uniform1f(maskProg.uniforms['u_temporalSmooth'], blend.temporalSmooth);
      gl.uniform1f(maskProg.uniforms['u_edgeFeather'], blend.edgeFeather);
      gl.uniform1f(maskProg.uniforms['u_threshold'], blend.maskThreshold);
      gl.uniform1i(maskProg.uniforms['u_mirror'], mirrorInt);
      gl.uniform1i(maskProg.uniforms['u_hasPrev'], this.hasPrevMask ? 1 : 0);

      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      this.maskPing = 1 - this.maskPing;
      this.hasPrevMask = true;
    }

    // Screen + Cam transparent cutout output (Background = Off)
    if (transparentCutout && hasMask) {
      const cutout = this.cutoutProg!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(cutout.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
      gl.uniform1i(cutout.uniforms['u_fgTex'], 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, nextMaskTex);
      gl.uniform1i(cutout.uniforms['u_maskTex'], 1);

      gl.uniform2f(cutout.uniforms['u_fgUvScale'], fgUv.scale[0], fgUv.scale[1]);
      gl.uniform2f(cutout.uniforms['u_fgUvOffset'], fgUv.offset[0], fgUv.offset[1]);
      gl.uniform1i(cutout.uniforms['u_mirror'], mirrorInt);
      gl.uniform1f(cutout.uniforms['u_spillSuppression'], blend.spillSuppression);
      gl.uniform3fv(cutout.uniforms['u_fgRoomColor'], this.fgRoomColor);

      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return;
    }

    // Upload plate background if needed and compute cover UV transform
    const bgUv = isPlateBg
      ? computeCoverUvTransform(bgMediaMeta.width, bgMediaMeta.height, this.width, this.height)
      : fgUv;

    if (activeBgMode === 'plate' && opts.bgMedia) {
      const isSameStaticImage =
        typeof HTMLImageElement !== 'undefined' &&
        opts.bgMedia instanceof HTMLImageElement &&
        opts.bgMedia === this.lastUploadedBgImg;

      if (!isSameStaticImage) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, opts.bgMedia);
        this.lastUploadedBgImg =
          typeof HTMLImageElement !== 'undefined' && opts.bgMedia instanceof HTMLImageElement
            ? opts.bgMedia
            : null;
      }
    }

    // Pass 2 & 3: ALWAYS compute separable half-res u_bgHaloTex (for Depth Blur AND Light Wrap)
    const blurProg = this.blurProg!;
    const blurSrcTex = activeBgMode === 'blur' ? this.fgTex! : this.bgTex!;
    const blurSrcMirror = activeBgMode === 'blur' ? mirrorInt : 0;
    const blurRadius =
      activeBgMode === 'blur'
        ? (0.35 + depthBlur * 0.65) * 6.5
        : Math.max(1.5, depthBlur * 5.2);

    // Pass 2: Horizontal Blur -> blurFboA
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA);
    gl.viewport(0, 0, halfW, halfH);
    gl.useProgram(blurProg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, blurSrcTex);
    gl.uniform1i(blurProg.uniforms['u_tex'], 0);
    gl.uniform2f(blurProg.uniforms['u_dir'], 1 / halfW, 0);
    gl.uniform1f(blurProg.uniforms['u_radius'], blurRadius * 0.65);
    gl.uniform1i(blurProg.uniforms['u_flipY'], 1);
    gl.uniform1i(blurProg.uniforms['u_mirror'], blurSrcMirror);
    gl.uniform2f(blurProg.uniforms['u_uvScale'], bgUv.scale[0], bgUv.scale[1]);
    gl.uniform2f(blurProg.uniforms['u_uvOffset'], bgUv.offset[0], bgUv.offset[1]);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Pass 3: Vertical Blur -> blurFboB (u_bgHaloTex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB);
    gl.viewport(0, 0, halfW, halfH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTexA);
    gl.uniform1i(blurProg.uniforms['u_tex'], 0);
    gl.uniform2f(blurProg.uniforms['u_dir'], 0, 1 / halfH);
    gl.uniform1f(blurProg.uniforms['u_radius'], blurRadius * 0.65);
    gl.uniform1i(blurProg.uniforms['u_flipY'], 0);
    gl.uniform1i(blurProg.uniforms['u_mirror'], 0);
    gl.uniform2f(blurProg.uniforms['u_uvScale'], 1, 1);
    gl.uniform2f(blurProg.uniforms['u_uvOffset'], 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Pass 4: Final Natural Composite & Relighting Pass
    const comp = this.compProg!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(comp.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.uniform1i(comp.uniforms['u_fgTex'], 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(comp.uniforms['u_bgSharpTex'], 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTexB);
    gl.uniform1i(comp.uniforms['u_bgHaloTex'], 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, nextMaskTex);
    gl.uniform1i(comp.uniforms['u_maskTex'], 3);

    gl.uniform2f(comp.uniforms['u_texelSize'], 1 / this.width, 1 / this.height);
    gl.uniform2f(comp.uniforms['u_fgUvScale'], fgUv.scale[0], fgUv.scale[1]);
    gl.uniform2f(comp.uniforms['u_fgUvOffset'], fgUv.offset[0], fgUv.offset[1]);
    gl.uniform2f(comp.uniforms['u_bgUvScale'], bgUv.scale[0], bgUv.scale[1]);
    gl.uniform2f(comp.uniforms['u_bgUvOffset'], bgUv.offset[0], bgUv.offset[1]);
    gl.uniform1i(comp.uniforms['u_mirror'], mirrorInt);
    gl.uniform1i(comp.uniforms['u_bgMode'], activeBgMode === 'plate' ? 2 : 1);

    gl.uniform1f(comp.uniforms['u_bgBokeh'], depthBlur);
    gl.uniform1f(comp.uniforms['u_lightWrap'], blend.lightWrap);
    gl.uniform1f(comp.uniforms['u_colorMatch'], blend.colorMatch);
    gl.uniform1f(comp.uniforms['u_spillSuppression'], blend.spillSuppression);
    gl.uniform1f(comp.uniforms['u_filmGrain'], blend.filmGrain);
    gl.uniform1f(comp.uniforms['u_time'], opts.timeSec ?? 0);

    gl.uniform3f(
      comp.uniforms['u_bgAmbient'],
      this.ambientSample.r,
      this.ambientSample.g,
      this.ambientSample.b,
    );
    gl.uniform1f(comp.uniforms['u_bgLuma'], this.ambientSample.luma);
    gl.uniform3fv(comp.uniforms['u_fgRoomColor'], this.fgRoomColor);

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private ensureCanvasSize(canvas: HTMLCanvasElement, w: number, h: number): void {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  private fillBackdrop(canvas: HTMLCanvasElement, color: string): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  private blitCanvas(src: HTMLCanvasElement, dst: HTMLCanvasElement): void {
    const ctx = dst.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
  }

  private render2dCover(
    source: HTMLVideoElement | HTMLCanvasElement,
    canvas: HTMLCanvasElement,
    mirror: boolean,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.drawCoverInRect(ctx, source, 0, 0, canvas.width, canvas.height, mirror);
  }

  private drawCoverInRect(
    ctx: CanvasRenderingContext2D,
    source: HTMLVideoElement | HTMLCanvasElement,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    mirror: boolean,
  ): void {
    const meta = getMediaSize(source);
    if (!meta.ready) return;
    const uv = computeCoverUvTransform(meta.width, meta.height, dw, dh);
    const sx = uv.offset[0] * meta.width;
    const sy = uv.offset[1] * meta.height;
    const sw = uv.scale[0] * meta.width;
    const sh = uv.scale[1] * meta.height;

    ctx.save();
    if (mirror) {
      ctx.translate(dx + dw, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
    } else {
      ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
    }
    ctx.restore();
  }

  private drawContain(
    ctx: CanvasRenderingContext2D,
    source: HTMLVideoElement | HTMLCanvasElement,
    destW: number,
    destH: number,
  ): void {
    const meta = getMediaSize(source);
    if (!meta.ready) return;
    const scale = Math.min(destW / meta.width, destH / meta.height);
    const drawW = meta.width * scale;
    const drawH = meta.height * scale;
    const dx = (destW - drawW) * 0.5;
    const dy = (destH - drawH) * 0.5;
    ctx.drawImage(source, dx, dy, drawW, drawH);
  }

  public dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    [
      this.fgTex,
      this.bgTex,
      this.rawMaskTex,
      this.maskTexA,
      this.maskTexB,
      this.blurTexA,
      this.blurTexB,
    ].forEach((t) => t && gl.deleteTexture(t));
    [this.maskFboA, this.maskFboB, this.blurFboA, this.blurFboB].forEach(
      (f) => f && gl.deleteFramebuffer(f),
    );
    [this.maskProg, this.blurProg, this.compProg, this.cutoutProg].forEach(
      (p) => p && gl.deleteProgram(p.program),
    );
    if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
    if (this.quadVao) gl.deleteVertexArray(this.quadVao);
    this.gl = null;
  }
}
