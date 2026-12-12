import type {
  AmbientLightSample,
  BackgroundKind,
  BlendSettings,
  CaptureMode,
  CropRect,
  PresenterLayout,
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
 * Eliminates segmentation flicker and snaps coarse mask edges cleanly to hair/clothing contours.
 */
const MASK_REFINE_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_rawMaskTex;
uniform sampler2D u_prevMaskTex;
uniform vec2 u_texelSize;
uniform float u_temporalSmooth;
uniform float u_edgeFeather;
uniform float u_threshold;
uniform int u_mirror;
uniform int u_hasPrev;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 uv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec2 prevUv = v_uv;

  vec3 centerFg = texture(u_fgTex, uv).rgb;
  float centerLuma = luma(centerFg);

  // Joint bilateral filter guided by foreground luminance edges
  float radius = mix(1.0, 3.8, u_edgeFeather);
  float sigmaColor = mix(0.09, 0.22, u_edgeFeather);
  float sumW = 0.0;
  float sumM = 0.0;

  for (int x = -2; x <= 2; x++) {
    for (int y = -2; y <= 2; y++) {
      vec2 offset = vec2(float(x), float(y)) * u_texelSize * radius;
      vec2 sUv = clamp(uv + offset, vec2(0.001), vec2(0.999));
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

  float refined = sumW > 0.0001 ? sumM / sumW : texture(u_rawMaskTex, uv).r;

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
 * AND for wide light-wrap halo sampling.
 */
const BLUR_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_dir;
uniform float u_radius;
uniform int u_flipY;

void main() {
  vec2 baseUv = vec2(v_uv.x, u_flipY == 1 ? 1.0 - v_uv.y : v_uv.y);
  if (u_radius <= 0.001) {
    outColor = texture(u_tex, baseUv);
    return;
  }

  // 9-tap optical kernel with subtle highlight weight for authentic lens bokeh
  float weights[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(u_tex, baseUv) * weights[0];
  float totalW = weights[0];

  for (int i = 1; i < 5; i++) {
    vec2 off = u_dir * float(i) * u_radius;
    vec4 s1 = texture(u_tex, clamp(baseUv + off, vec2(0.001), vec2(0.999)));
    vec4 s2 = texture(u_tex, clamp(baseUv - off, vec2(0.001), vec2(0.999)));
    // Slight specular highlight boost for creamy bokeh discs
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
 * Combines:
 *  - Edge spill suppression (eliminates original room halo on hair & shoulders)
 *  - Hollywood Light Wrap (wraps background radiance softly across subject rim)
 *  - Skin-preserving ambient color & exposure matching to virtual background
 *  - Unified fine optical film grain across foreground + background
 *  - Live Before/After split comparison wiper
 */
const COMPOSITE_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_bgTex;
uniform sampler2D u_maskTex;

uniform vec2 u_texelSize;
uniform int u_mirror;
uniform int u_bgMode; // 0=none(raw), 1=virtual/blur, 2=solid/chroma
uniform vec3 u_solidColor;

uniform float u_lightWrap;
uniform float u_colorMatch;
uniform float u_spillSuppression;
uniform float u_filmGrain;
uniform float u_subjectExposure;
uniform float u_subjectWarmth;
uniform float u_time;

uniform vec3 u_bgAmbient;
uniform float u_bgLuma;
uniform vec3 u_fgRoomColor;

uniform float u_compareSplit; // -1 = disabled, 0..1 = split X position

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
  vec2 fgUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec2 maskUv = v_uv;

  vec3 fgRaw = texture(u_fgTex, fgUv).rgb;

  // Before/After split comparison left side shows unblended raw camera feed
  if (u_compareSplit >= 0.0 && v_uv.x < u_compareSplit) {
    outColor = vec4(fgRaw, 1.0);
    return;
  }

  if (u_bgMode == 0) {
    // Raw camera with optional exposure/warmth polish
    vec3 col = fgRaw * pow(2.0, u_subjectExposure * 0.6);
    col.r *= 1.0 + u_subjectWarmth * 0.12;
    col.b *= 1.0 - u_subjectWarmth * 0.12;
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  vec3 bg = (u_bgMode == 2) ? u_solidColor : texture(u_bgTex, v_uv).rgb;
  float alpha = texture(u_maskTex, maskUv).r;

  // Compute blurred matte around current pixel to detect subject rim for Light Wrap & Spill Suppression
  float rimAccum = 0.0;
  float rimSamples = 0.0;
  float wrapSpread = mix(3.0, 14.0, u_lightWrap);
  for (int x = -2; x <= 2; x++) {
    for (int y = -2; y <= 2; y++) {
      vec2 off = vec2(float(x), float(y)) * u_texelSize * wrapSpread;
      rimAccum += texture(u_maskTex, clamp(maskUv + off, vec2(0.001), vec2(0.999))).r;
      rimSamples += 1.0;
    }
  }
  float blurredAlpha = rimAccum / rimSamples;

  // 1. Edge Spill Suppression (de-fringe semi-transparent hair/shoulder pixels)
  vec3 fg = fgRaw;
  float edgeBand = smoothstep(0.03, 0.35, alpha) * (1.0 - smoothstep(0.55, 0.96, alpha));
  if (u_spillSuppression > 0.01 && edgeBand > 0.001) {
    // Pull semi-transparent boundary pixels away from original room wall tint
    float fgL = luma(fg);
    vec3 neutralized = mix(fg, vec3(fgL), 0.32 * u_spillSuppression);
    // Un-premultiply partial room contamination subtly toward subject interior luminance
    vec3 decontaminated = (fg - u_fgRoomColor * (1.0 - alpha) * 0.38 * u_spillSuppression) /
      max(0.35, 1.0 - (1.0 - alpha) * 0.38 * u_spillSuppression);
    fg = mix(fg, mix(neutralized, clamp(decontaminated, 0.0, 1.0), 0.65), edgeBand * u_spillSuppression);
  }

  // 2. Ambient Color & Lighting Harmonization (skin-preserving relighting)
  if (u_bgMode == 1 && u_colorMatch > 0.01) {
    float fgL = luma(fg);
    // Protect mid-highlight skin hues while letting shadows & rim adopt virtual room color temperature
    float shadowWeight = clamp(1.15 - fgL * 0.72, 0.25, 1.0);
    vec3 ambientNorm = u_bgAmbient / max(0.22, luma(u_bgAmbient));
    ambientNorm = clamp(ambientNorm, vec3(0.76), vec3(1.28));

    // Subtle color temperature shift toward background environment
    vec3 colorMatched = fg * mix(vec3(1.0), ambientNorm, u_colorMatch * 0.42 * shadowWeight);

    // Subtle lift in dark shadows so subject blacks match the virtual room's black floor
    vec3 ambientFill = u_bgAmbient * 0.14 * u_colorMatch * (1.0 - fgL) * (1.0 - fgL);
    colorMatched += ambientFill;

    // Gentle exposure harmony with background brightness
    float targetExp = clamp((u_bgLuma - 0.45) * 0.36 * u_colorMatch, -0.18, 0.18);
    colorMatched *= pow(2.0, targetExp);

    fg = clamp(colorMatched, 0.0, 1.0);
  }

  // Manual fine-tune exposure & warmth
  fg *= pow(2.0, u_subjectExposure * 0.65);
  fg.r *= 1.0 + u_subjectWarmth * 0.14;
  fg.b *= 1.0 - u_subjectWarmth * 0.14;
  fg = clamp(fg, 0.0, 1.0);

  // 3. Hollywood Light Wrap: bleeds soft blurred virtual background radiance across silhouette edge
  if (u_bgMode == 1 && u_lightWrap > 0.01) {
    // Sample wide blurred background halo for smooth light bounce
    vec3 bgHalo = (
      texture(u_bgTex, clamp(v_uv + vec2(u_texelSize.x * 8.0, 0.0), 0.001, 0.999)).rgb +
      texture(u_bgTex, clamp(v_uv - vec2(u_texelSize.x * 8.0, 0.0), 0.001, 0.999)).rgb +
      texture(u_bgTex, clamp(v_uv + vec2(0.0, u_texelSize.y * 8.0), 0.001, 0.999)).rgb +
      texture(u_bgTex, clamp(v_uv - vec2(0.0, u_texelSize.y * 8.0), 0.001, 0.999)).rgb +
      bg
    ) * 0.2;

    float innerRim = clamp((1.0 - blurredAlpha) * alpha * 2.4, 0.0, 1.0);
    float wrapStrength = innerRim * u_lightWrap * 0.72 * (0.45 + luma(bgHalo) * 0.95);
    vec3 wrapped = screenBlend(fg, bgHalo * 0.85);
    fg = mix(fg, wrapped, clamp(wrapStrength, 0.0, 0.78));
  }

  // Composite subject over virtual background
  vec3 comp = mix(bg, fg, alpha);

  // 4. Unified Optical Camera Sensor Grain (ties both layers into one shared lens texture)
  if (u_bgMode == 1 && u_filmGrain > 0.005) {
    float n = hash12(gl_FragCoord.xy + fract(u_time * 37.13) * 500.0) - 0.5;
    float grainAmt = u_filmGrain * 0.042;
    comp = clamp(comp + vec3(n * grainAmt), 0.0, 1.0);
  }

  // Subtle subtle studio vignette for cohesive framing when virtual background is active
  if (u_bgMode == 1) {
    vec2 centered = v_uv - 0.5;
    float vig = 1.0 - dot(centered, centered) * 0.16;
    comp *= vig;
  }

  outColor = vec4(comp, 1.0);
}
`;

/**
 * Pass 5: Cutout Mask Alpha Output for Screen + Floating Cutout Presenter mode.
 * Outputs RGBA where RGB is naturally relit foreground and A is refined anti-aliased alpha.
 */
const CUTOUT_ALPHA_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fgTex;
uniform sampler2D u_maskTex;
uniform int u_mirror;
uniform float u_spillSuppression;
uniform float u_subjectExposure;
uniform float u_subjectWarmth;
uniform vec3 u_fgRoomColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 fgUv = vec2(u_mirror == 1 ? 1.0 - v_uv.x : v_uv.x, 1.0 - v_uv.y);
  vec3 fg = texture(u_fgTex, fgUv).rgb;
  float alpha = texture(u_maskTex, v_uv).r;

  float edgeBand = smoothstep(0.04, 0.35, alpha) * (1.0 - smoothstep(0.6, 0.95, alpha));
  if (u_spillSuppression > 0.01 && edgeBand > 0.001) {
    float fgL = luma(fg);
    vec3 neutralized = mix(fg, vec3(fgL), 0.3 * u_spillSuppression);
    vec3 decontaminated = (fg - u_fgRoomColor * (1.0 - alpha) * 0.36 * u_spillSuppression) /
      max(0.35, 1.0 - (1.0 - alpha) * 0.36 * u_spillSuppression);
    fg = mix(fg, mix(neutralized, clamp(decontaminated, 0.0, 1.0), 0.65), edgeBand * u_spillSuppression);
  }

  fg *= pow(2.0, u_subjectExposure * 0.65);
  fg.r *= 1.0 + u_subjectWarmth * 0.14;
  fg.b *= 1.0 - u_subjectWarmth * 0.14;

  outColor = vec4(clamp(fg, 0.0, 1.0), alpha);
}
`;

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 0.69, 0.25];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function estimateKelvin(r: number, _g: number, b: number): number {
  const ratio = (r + 0.05) / (b + 0.05);
  // Warm ratios (>1.15) map to ~2800K-4200K; cool ratios (<0.9) map to ~6000K-8000K
  const kelvin = 5600 / Math.max(0.55, Math.min(2.1, ratio));
  return Math.round(Math.max(2600, Math.min(8200, kelvin)) / 50) * 50;
}

export interface CompositeFrameInput {
  captureMode: CaptureMode;
  fgSource: HTMLVideoElement | HTMLCanvasElement | null;
  screenSource: HTMLVideoElement | HTMLCanvasElement | null;
  bgKind: BackgroundKind;
  bgMedia: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null;
  bgColor: string;
  maskData: Uint8Array | null;
  maskWidth: number;
  maskHeight: number;
  blend: BlendSettings;
  mirrorCamera: boolean;
  presenterLayout: PresenterLayout;
  cropRect: CropRect;
  compareSplit: number | null; // null = off, 0..1 = split position
  timeSec: number;
}

/**
 * Real-time WebGL2 multi-pass compositor for natural virtual background blending,
 * light wrap, spill suppression, ambient relighting, screen+cutout PiP, and crop export.
 */
export class WebGLCompositor {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private width = 1280;
  private height = 720;

  private quadVao: WebGLVertexArrayObject | null = null;
  private maskProg: WebGLProgram | null = null;
  private blurProg: WebGLProgram | null = null;
  private compProg: WebGLProgram | null = null;
  private cutoutProg: WebGLProgram | null = null;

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

  // Small CPU sampler canvas for ambient light + room tint estimation
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private ambientSample: AmbientLightSample = { r: 0.52, g: 0.48, b: 0.42, luma: 0.49, kelvin: 4400 };
  private fgRoomColor: [number, number, number] = [0.65, 0.67, 0.68];
  private frameCount = 0;

  // Reusable shadow/staging canvas for Screen + Cutout PiP composition
  private stage2dCanvas: HTMLCanvasElement;
  private stage2dCtx: CanvasRenderingContext2D;

  constructor(width = 1280, height = 720) {
    this.width = width;
    this.height = height;

    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = width;
    this.glCanvas.height = height;

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 16;
    this.sampleCanvas.height = 9;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true })!;

    this.stage2dCanvas = document.createElement('canvas');
    this.stage2dCanvas.width = width;
    this.stage2dCanvas.height = height;
    this.stage2dCtx = this.stage2dCanvas.getContext('2d')!;

    this.initWebGL();
  }

  public getAmbientLight(): AmbientLightSample {
    return this.ambientSample;
  }

  public get isWebGL2(): boolean {
    return this.gl !== null;
  }

  public resize(width: number, height: number): void {
    if (this.width === width && this.height === height) return;
    this.width = width;
    this.height = height;
    this.glCanvas.width = width;
    this.glCanvas.height = height;
    this.stage2dCanvas.width = width;
    this.stage2dCanvas.height = height;
    if (this.gl) {
      this.allocateRenderTargets(this.gl);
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

    // Fullscreen quad
    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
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
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed: ${log}`);
    }
    return shader;
  }

  private createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
    const vs = this.createShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = this.createShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'a_pos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`Program link failed: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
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
    // Cleanup old targets if resizing
    [this.maskFboA, this.maskFboB, this.blurFboA, this.blurFboB].forEach((f) => f && gl.deleteFramebuffer(f));
    [this.maskTexA, this.maskTexB, this.blurTexA, this.blurTexB].forEach((t) => t && gl.deleteTexture(t));

    // Half-res mask FBOs for fast bilateral smoothing with crisp edges
    const mw = Math.max(320, Math.round(this.width * 0.5));
    const mh = Math.max(180, Math.round(this.height * 0.5));
    const mA = this.createFboTarget(gl, mw, mh);
    const mB = this.createFboTarget(gl, mw, mh);
    this.maskFboA = mA.fbo;
    this.maskTexA = mA.tex;
    this.maskFboB = mB.fbo;
    this.maskTexB = mB.tex;

    // Half-res blur targets for 4x faster, creamier optical lens bokeh
    const bw = Math.max(320, Math.round(this.width * 0.5));
    const bh = Math.max(180, Math.round(this.height * 0.5));
    const bA = this.createFboTarget(gl, bw, bh);
    const bB = this.createFboTarget(gl, bw, bh);
    this.blurFboA = bA.fbo;
    this.blurTexA = bA.tex;
    this.blurFboB = bB.fbo;
    this.blurTexB = bB.tex;
    this.hasPrevMask = false;
  }

  private sampleBackgroundAmbient(
    bgSource: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null,
    bgKind: BackgroundKind,
    bgColor: string,
  ): void {
    if (bgKind === 'color' || bgKind === 'chroma') {
      const [r, g, b] = hexToRgb01(bgColor);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      this.ambientSample = { r, g, b, luma, kelvin: estimateKelvin(r, g, b) };
      return;
    }
    if (!bgSource) return;

    try {
      this.sampleCtx.drawImage(bgSource, 0, 0, 16, 9);
      const data = this.sampleCtx.getImageData(0, 0, 16, 9).data;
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
      this.ambientSample = { r, g, b, luma, kelvin: estimateKelvin(r, g, b) };
    } catch {
      // Ignore cross-origin or unready video frames
    }
  }

  private sampleFgRoomCorners(fgSource: HTMLVideoElement | HTMLCanvasElement): void {
    try {
      this.sampleCtx.drawImage(fgSource, 0, 0, 16, 9);
      const d = this.sampleCtx.getImageData(0, 0, 16, 9).data;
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
      // Ignore unready frames
    }
  }

  /**
   * Renders the complete studio frame into:
   * - `previewCanvas`: the full 16:9 interactive monitor canvas
   * - `recordCanvas`: the exact cropped/aspect-matched recording output canvas
   */
  public render(
    input: CompositeFrameInput,
    previewCanvas: HTMLCanvasElement,
    recordCanvas?: HTMLCanvasElement | null,
  ): void {
    this.frameCount++;

    // Sample ambient background light & room fringe color every 15 frames
    if (this.frameCount % 15 === 1) {
      const bgToSample = input.bgKind === 'blur' ? input.fgSource : input.bgMedia;
      this.sampleBackgroundAmbient(bgToSample, input.bgKind, input.bgColor);
      if (input.fgSource) {
        this.sampleFgRoomCorners(input.fgSource);
      }
    }

    const stageW = this.width;
    const stageH = this.height;
    const sCtx = this.stage2dCtx;

    if (input.captureMode === 'screen') {
      sCtx.fillStyle = '#0c0d10';
      sCtx.fillRect(0, 0, stageW, stageH);
      if (input.screenSource) {
        this.drawContain(sCtx, input.screenSource, stageW, stageH);
      }
    } else if (input.captureMode === 'screen-cutout') {
      // Draw screen full frame first
      sCtx.fillStyle = '#0c0d10';
      sCtx.fillRect(0, 0, stageW, stageH);
      if (input.screenSource) {
        this.drawContain(sCtx, input.screenSource, stageW, stageH);
      }
      // Composite presenter cutout on top
      if (input.fgSource) {
        this.renderPresenterOverStage(sCtx, input, stageW, stageH);
      }
    } else {
      // 'camera' or 'cutout-crop' -> full WebGL2 natural virtual background composite
      if (input.fgSource) {
        this.renderWebGLComposite(input, false);
        sCtx.clearRect(0, 0, stageW, stageH);
        sCtx.drawImage(this.glCanvas, 0, 0, stageW, stageH);
      } else {
        sCtx.fillStyle = '#111214';
        sCtx.fillRect(0, 0, stageW, stageH);
      }
    }

    // Blit full stage into preview canvas
    const pCtx = previewCanvas.getContext('2d');
    if (pCtx) {
      if (previewCanvas.width !== stageW || previewCanvas.height !== stageH) {
        previewCanvas.width = stageW;
        previewCanvas.height = stageH;
      }
      pCtx.drawImage(this.stage2dCanvas, 0, 0, stageW, stageH);
    }

    // Blit cropped/framed region into recording output canvas
    if (recordCanvas) {
      const rCtx = recordCanvas.getContext('2d');
      if (rCtx) {
        const sx = Math.round(input.cropRect.x * stageW);
        const sy = Math.round(input.cropRect.y * stageH);
        const sw = Math.max(2, Math.round(input.cropRect.w * stageW));
        const sh = Math.max(2, Math.round(input.cropRect.h * stageH));
        rCtx.clearRect(0, 0, recordCanvas.width, recordCanvas.height);
        rCtx.drawImage(
          this.stage2dCanvas,
          sx,
          sy,
          sw,
          sh,
          0,
          0,
          recordCanvas.width,
          recordCanvas.height,
        );
      }
    }
  }

  private renderPresenterOverStage(
    ctx: CanvasRenderingContext2D,
    input: CompositeFrameInput,
    stageW: number,
    stageH: number,
  ): void {
    const { presenterLayout } = input;
    const isSilhouette = presenterLayout.shape === 'silhouette';

    // Run WebGL pass: transparent alpha cutout for silhouette, or blended studio backdrop for card/circle
    this.renderWebGLComposite(input, isSilhouette);

    const boxH = stageH * presenterLayout.scale;
    const boxW = presenterLayout.shape === 'circle' ? boxH : boxH * (16 / 9);
    const cx = presenterLayout.x * stageW;
    const cy = presenterLayout.y * stageH;
    const left = cx - boxW * 0.5;
    const top = cy - boxH * 0.5;

    ctx.save();
    if (presenterLayout.shadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = isSilhouette ? 24 : 32;
      ctx.shadowOffsetY = 8;
    }

    if (presenterLayout.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(cx, cy, boxH * 0.5, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      // Center-crop square from 16:9 glCanvas
      const srcSquare = this.height;
      const srcX = (this.width - srcSquare) * 0.5;
      ctx.drawImage(this.glCanvas, srcX, 0, srcSquare, srcSquare, left, top, boxW, boxH);
      ctx.restore();

      // Subtle rim ring
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, boxH * 0.5 - 1, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(243, 242, 238, 0.28)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    } else if (presenterLayout.shape === 'rounded') {
      const r = 20;
      ctx.beginPath();
      ctx.roundRect(left, top, boxW, boxH, r);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(this.glCanvas, 0, 0, this.width, this.height, left, top, boxW, boxH);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(left + 1, top + 1, boxW - 2, boxH - 2, r);
      ctx.strokeStyle = 'rgba(243, 242, 238, 0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else {
      // Free floating silhouette cutout directly over screen content
      ctx.drawImage(this.glCanvas, 0, 0, this.width, this.height, left, top, boxW, boxH);
      ctx.restore();
    }
  }

  private renderWebGLComposite(input: CompositeFrameInput, transparentCutout: boolean): void {
    const gl = this.gl;
    if (!gl || !input.fgSource) return;

    // Upload foreground texture
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input.fgSource);

    // Upload raw segmentation mask texture (R8)
    const hasMask = Boolean(input.maskData && input.maskWidth > 0 && input.maskHeight > 0);
    if (hasMask && input.maskData) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        input.maskWidth,
        input.maskHeight,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        input.maskData,
      );
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }

    const mw = Math.max(320, Math.round(this.width * 0.5));
    const mh = Math.max(180, Math.round(this.height * 0.5));

    // Pass 1: Temporal EMA + Guided Bilateral Mask Refinement
    const prevMaskTex = this.maskPing === 0 ? this.maskTexA! : this.maskTexB!;
    const nextMaskFbo = this.maskPing === 0 ? this.maskFboB! : this.maskFboA!;
    const nextMaskTex = this.maskPing === 0 ? this.maskTexB! : this.maskTexA!;

    if (hasMask) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, nextMaskFbo);
      gl.viewport(0, 0, mw, mh);
      gl.useProgram(this.maskProg);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
      gl.uniform1i(gl.getUniformLocation(this.maskProg!, 'u_fgTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.rawMaskTex);
      gl.uniform1i(gl.getUniformLocation(this.maskProg!, 'u_rawMaskTex'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, prevMaskTex);
      gl.uniform1i(gl.getUniformLocation(this.maskProg!, 'u_prevMaskTex'), 2);

      gl.uniform2f(gl.getUniformLocation(this.maskProg!, 'u_texelSize'), 1 / mw, 1 / mh);
      gl.uniform1f(gl.getUniformLocation(this.maskProg!, 'u_temporalSmooth'), input.blend.temporalSmooth);
      gl.uniform1f(gl.getUniformLocation(this.maskProg!, 'u_edgeFeather'), input.blend.edgeFeather);
      gl.uniform1f(gl.getUniformLocation(this.maskProg!, 'u_threshold'), input.blend.maskThreshold);
      gl.uniform1i(gl.getUniformLocation(this.maskProg!, 'u_mirror'), input.mirrorCamera ? 1 : 0);
      gl.uniform1i(gl.getUniformLocation(this.maskProg!, 'u_hasPrev'), this.hasPrevMask ? 1 : 0);

      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      this.maskPing = 1 - this.maskPing;
      this.hasPrevMask = true;
    }

    // If rendering floating cutout over screen, output transparent RGBA
    if (transparentCutout && hasMask) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.cutoutProg);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
      gl.uniform1i(gl.getUniformLocation(this.cutoutProg!, 'u_fgTex'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, nextMaskTex);
      gl.uniform1i(gl.getUniformLocation(this.cutoutProg!, 'u_maskTex'), 1);

      gl.uniform1i(gl.getUniformLocation(this.cutoutProg!, 'u_mirror'), input.mirrorCamera ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(this.cutoutProg!, 'u_spillSuppression'), input.blend.spillSuppression);
      gl.uniform1f(gl.getUniformLocation(this.cutoutProg!, 'u_subjectExposure'), input.blend.subjectExposure);
      gl.uniform1f(gl.getUniformLocation(this.cutoutProg!, 'u_subjectWarmth'), input.blend.subjectWarmth);
      gl.uniform3fv(gl.getUniformLocation(this.cutoutProg!, 'u_fgRoomColor'), this.fgRoomColor);

      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return;
    }

    // Determine background mode & prepare blurred virtual background texture
    let bgMode = 0; // raw
    if (hasMask) {
      if (input.bgKind === 'color' || input.bgKind === 'chroma') {
        bgMode = 2;
      } else if (input.bgKind === 'blur') {
        bgMode = 1;
      } else if (input.bgKind !== 'none' && input.bgMedia) {
        bgMode = 1;
      }
    }

    let finalBgTex: WebGLTexture = this.blurTexB!;
    if (bgMode === 1) {
      const bgSourceTex = input.bgKind === 'blur' ? this.fgTex! : this.bgTex!;
      if (input.bgKind !== 'blur' && input.bgMedia) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input.bgMedia);
      }

      const blurRadius =
        input.bgKind === 'blur'
          ? Math.max(0.25, input.blend.bgBokeh) * 6.5
          : input.blend.bgBokeh * 4.5;

      const bw = Math.max(320, Math.round(this.width * 0.5));
      const bh = Math.max(180, Math.round(this.height * 0.5));

      // Pass 2: Horizontal Bokeh Blur (half-res)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA);
      gl.viewport(0, 0, bw, bh);
      gl.useProgram(this.blurProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bgSourceTex);
      gl.uniform1i(gl.getUniformLocation(this.blurProg!, 'u_tex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.blurProg!, 'u_dir'), 1 / bw, 0);
      gl.uniform1f(gl.getUniformLocation(this.blurProg!, 'u_radius'), blurRadius * 0.65);
      gl.uniform1i(gl.getUniformLocation(this.blurProg!, 'u_flipY'), 1);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Pass 3: Vertical Bokeh Blur (half-res)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB);
      gl.viewport(0, 0, bw, bh);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.blurTexA);
      gl.uniform1i(gl.getUniformLocation(this.blurProg!, 'u_tex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.blurProg!, 'u_dir'), 0, 1 / bh);
      gl.uniform1f(gl.getUniformLocation(this.blurProg!, 'u_radius'), blurRadius * 0.65);
      gl.uniform1i(gl.getUniformLocation(this.blurProg!, 'u_flipY'), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      finalBgTex = this.blurTexB!;
    }

    // Pass 4: Final Natural Composite & Relighting Pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.compProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg!, 'u_fgTex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, finalBgTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg!, 'u_bgTex'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, nextMaskTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg!, 'u_maskTex'), 2);

    gl.uniform2f(gl.getUniformLocation(this.compProg!, 'u_texelSize'), 1 / this.width, 1 / this.height);
    gl.uniform1i(gl.getUniformLocation(this.compProg!, 'u_mirror'), input.mirrorCamera ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(this.compProg!, 'u_bgMode'), bgMode);
    gl.uniform3fv(gl.getUniformLocation(this.compProg!, 'u_solidColor'), hexToRgb01(input.bgColor));

    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_lightWrap'), input.blend.lightWrap);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_colorMatch'), input.blend.colorMatch);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_spillSuppression'), input.blend.spillSuppression);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_filmGrain'), input.blend.filmGrain);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_subjectExposure'), input.blend.subjectExposure);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_subjectWarmth'), input.blend.subjectWarmth);
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_time'), input.timeSec);

    gl.uniform3f(
      gl.getUniformLocation(this.compProg!, 'u_bgAmbient'),
      this.ambientSample.r,
      this.ambientSample.g,
      this.ambientSample.b,
    );
    gl.uniform1f(gl.getUniformLocation(this.compProg!, 'u_bgLuma'), this.ambientSample.luma);
    gl.uniform3fv(gl.getUniformLocation(this.compProg!, 'u_fgRoomColor'), this.fgRoomColor);
    gl.uniform1f(
      gl.getUniformLocation(this.compProg!, 'u_compareSplit'),
      input.compareSplit === null ? -1.0 : input.compareSplit,
    );

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private drawContain(
    ctx: CanvasRenderingContext2D,
    source: HTMLVideoElement | HTMLCanvasElement,
    destW: number,
    destH: number,
  ): void {
    const srcW = source instanceof HTMLVideoElement ? source.videoWidth || destW : source.width;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight || destH : source.height;
    if (!srcW || !srcH) return;
    const scale = Math.min(destW / srcW, destH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const dx = (destW - drawW) * 0.5;
    const dy = (destH - drawH) * 0.5;
    ctx.drawImage(source, dx, dy, drawW, drawH);
  }

  public dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    [this.fgTex, this.bgTex, this.rawMaskTex, this.maskTexA, this.maskTexB, this.blurTexA, this.blurTexB].forEach(
      (t) => t && gl.deleteTexture(t),
    );
    [this.maskFboA, this.maskFboB, this.blurFboA, this.blurFboB].forEach(
      (f) => f && gl.deleteFramebuffer(f),
    );
    [this.maskProg, this.blurProg, this.compProg, this.cutoutProg].forEach(
      (p) => p && gl.deleteProgram(p),
    );
    this.gl = null;
  }
}
