import type { BackgroundPlate, GeminiImageModel } from '../types/studio';

export const GEMINI_IMAGE_MODELS = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
] as const;

export const GEMINI_API_KEY_STORAGE_KEY = 'framecut.gemini_api_key';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export function loadGeminiApiKey(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(apiKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const trimmed = apiKey.trim();
    if (!trimmed) {
      localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
      return;
    }
    localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function clearGeminiApiKey(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function captureCameraSnapshotBase64(video: HTMLVideoElement): string {
  if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2) {
    throw new Error('Live camera frame is not ready yet. Wait for video preview before capturing.');
  }

  const maxWidth = 1024;
  const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
  const targetW = Math.max(2, Math.round(video.videoWidth * scale));
  const targetH = Math.max(2, Math.round(video.videoHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to create snapshot canvas context.');
  }

  ctx.drawImage(video, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) {
    throw new Error('Failed to encode webcam snapshot as JPEG.');
  }
  return dataUrl.slice(commaIndex + 1);
}

export function buildBackgroundPrompt(
  userPrompt: string,
  hasCameraReference: boolean,
): string {
  const cleanPrompt =
    userPrompt.trim() ||
    'modern minimalist architectural creative studio with warm timber accents and soft window light';

  if (hasCameraReference) {
    return [
      `Create a photorealistic empty interior studio backdrop plate: ${cleanPrompt}.`,
      'Inspect the attached webcam reference frame carefully and match its exact eye-level camera angle, horizon line height, focal length perspective, key-light direction, shadow softness, and ambient color temperature.',
      'Generate ONLY the empty background environment behind the presenter: include NO people, NO hands, NO silhouettes, NO text overlays, NO watermarks, and leave clean uncluttered negative space in the center-lower frame for a seated creator.',
    ].join(' ');
  }

  return [
    `Create a photorealistic 16:9 empty interior studio backdrop plate: ${cleanPrompt}.`,
    'Use natural eye-level camera perspective, believable studio depth of field, cohesive key and ambient lighting, NO people, NO text overlays, NO watermarks, and clean uncluttered negative space in the center for a seated presenter.',
  ].join(' ');
}

export interface BuildGenerateContentRequestOptions {
  model: GeminiImageModel;
  prompt: string;
  cameraFrameBase64?: string | null;
  aspectRatio?: string;
  imageSize?: string;
}

export type GeminiRequestPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export interface GeminiGenerateContentPayload {
  contents: Array<{
    role: 'user';
    parts: GeminiRequestPart[];
  }>;
  generationConfig: {
    responseModalities: ['IMAGE'];
    thinkingConfig: { thinkingLevel: 'MINIMAL' };
    imageConfig: {
      aspectRatio: string;
      imageSize: string;
      background?: 'OPAQUE';
    };
  };
}

export interface BuiltGenerateContentRequest {
  endpoint: string;
  body: GeminiGenerateContentPayload;
}

export function buildGenerateContentRequest(
  options: BuildGenerateContentRequestOptions,
): BuiltGenerateContentRequest {
  const {
    model,
    prompt,
    cameraFrameBase64,
    aspectRatio = '16:9',
    imageSize = '2K',
  } = options;

  const cleanSnapshot = cameraFrameBase64?.trim() ?? '';
  const hasCameraReference = cleanSnapshot.length > 0;

  const parts: GeminiRequestPart[] = [];
  if (hasCameraReference) {
    parts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: cleanSnapshot,
      },
    });
  }
  parts.push({
    text: buildBackgroundPrompt(prompt, hasCameraReference),
  });

  const imageConfig: GeminiGenerateContentPayload['generationConfig']['imageConfig'] = {
    aspectRatio,
    imageSize,
  };

  // background: 'OPAQUE' is supported exclusively on gemini-nano-banana-3
  if (model === 'gemini-nano-banana-3') {
    imageConfig.background = 'OPAQUE';
  }

  return {
    endpoint: `${GEMINI_API_BASE}/${model}:generateContent`,
    body: {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
        imageConfig,
      },
    },
  };
}

interface RawGeminiPart {
  thought?: boolean;
  text?: string;
  inlineData?: { mimeType?: string; mime_type?: string; data?: string };
  inline_data?: { mimeType?: string; mime_type?: string; data?: string };
}

interface RawGeminiResponse {
  error?: { message?: string; status?: string };
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  candidates?: Array<{
    finishReason?: string;
    finishMessage?: string;
    content?: {
      parts?: RawGeminiPart[];
    };
  }>;
}

export function extractGeneratedImageFromResponse(
  json: unknown,
): { mimeType: string; base64: string } {
  if (!json || typeof json !== 'object') {
    throw new Error('Gemini API returned an invalid empty response.');
  }

  const res = json as RawGeminiResponse;
  if (res.error?.message) {
    throw new Error(res.error.message);
  }

  if (res.promptFeedback?.blockReason) {
    const detail = res.promptFeedback.blockReasonMessage
      ? `: ${res.promptFeedback.blockReasonMessage}`
      : '';
    throw new Error(
      `Prompt blocked by Gemini safety filter (${res.promptFeedback.blockReason})${detail}. Try rewording your studio description.`,
    );
  }

  const candidate = res.candidates?.[0];
  if (!candidate) {
    throw new Error('Gemini returned no image candidates. Please try again.');
  }

  const parts = candidate.content?.parts ?? [];
  let fallbackText = '';

  for (const part of parts) {
    if (part.thought === true) {
      continue;
    }

    const inline = part.inlineData ?? part.inline_data;
    if (inline && typeof inline.data === 'string' && inline.data.length > 0) {
      return {
        mimeType: inline.mimeType ?? inline.mime_type ?? 'image/png',
        base64: inline.data,
      };
    }

    if (typeof part.text === 'string' && part.text.trim()) {
      fallbackText = part.text.trim();
    }
  }

  if (candidate.finishReason && candidate.finishReason !== 'STOP') {
    const msg = candidate.finishMessage ? `: ${candidate.finishMessage}` : '';
    throw new Error(
      `Gemini stopped before producing an image (${candidate.finishReason})${msg}.`,
    );
  }

  if (fallbackText) {
    throw new Error(`Gemini returned text instead of an image: ${fallbackText}`);
  }

  throw new Error('Gemini response did not contain a generated image.');
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function loadImageFromObjectUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode generated studio image.'));
    };
    img.src = url;
  });
}

export function revokeBackgroundPlate(plate: Pick<BackgroundPlate, 'url'>): void {
  if (plate.url.startsWith('blob:')) {
    URL.revokeObjectURL(plate.url);
  }
}

function mapGeminiHttpError(
  status: number,
  model: GeminiImageModel,
  apiMessage?: string,
): Error {
  const detail = apiMessage?.trim();
  switch (status) {
    case 401:
      return new Error(
        detail
          ? `Invalid Gemini API key (HTTP 401): ${detail}`
          : 'Invalid Gemini API key (HTTP 401). Check your key in Google AI Studio.',
      );
    case 403:
      return new Error(
        detail
          ? `Access denied (HTTP 403): ${detail}. Nano Banana 3 requires a valid key on a billing-enabled paid Gemini API tier.`
          : 'Access denied (HTTP 403): Invalid key permissions or a billing-enabled paid Gemini API tier is required for Nano Banana 3.',
      );
    case 404:
      return new Error(
        detail
          ? `Model "${model}" unavailable (HTTP 404): ${detail}`
          : `Gemini model "${model}" was not found or is unavailable for your API key (HTTP 404).`,
      );
    case 429:
      return new Error(
        detail
          ? `Gemini quota or rate limit exceeded (HTTP 429): ${detail}`
          : 'Gemini API rate limit or quota exceeded (HTTP 429). Please wait and retry.',
      );
    case 400:
      return new Error(
        detail
          ? `Gemini rejected the request (HTTP 400): ${detail}`
          : 'Gemini rejected the image generation request (HTTP 400).',
      );
    default:
      return new Error(
        detail
          ? `Gemini API error (HTTP ${status}): ${detail}`
          : `Gemini API request failed with HTTP ${status}.`,
      );
  }
}

export interface GenerateSceneMatchedBackgroundOptions {
  apiKey: string;
  prompt: string;
  model?: GeminiImageModel;
  video?: HTMLVideoElement | null;
  cameraFrameBase64?: string | null;
  aspectRatio?: string;
  imageSize?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export async function generateSceneMatchedBackground(
  options: GenerateSceneMatchedBackgroundOptions,
): Promise<BackgroundPlate> {
  const trimmedKey = options.apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Enter your Gemini API key to generate AI studio backgrounds.');
  }

  const model: GeminiImageModel = options.model ?? 'gemini-nano-banana-3';
  let snapshotBase64 = options.cameraFrameBase64 ?? null;

  if (!snapshotBase64 && options.video && options.video.readyState >= 2 && options.video.videoWidth > 0) {
    snapshotBase64 = captureCameraSnapshotBase64(options.video);
  }

  const { endpoint, body } = buildGenerateContentRequest({
    model,
    prompt: options.prompt,
    cameraFrameBase64: snapshotBase64,
    aspectRatio: options.aspectRatio,
    imageSize: options.imageSize,
  });

  const doFetch = options.fetchImpl ?? fetch;
  const response = await doFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': trimmedKey,
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const apiMessage = (payload as RawGeminiResponse | null)?.error?.message;
    throw mapGeminiHttpError(response.status, model, apiMessage);
  }

  const { mimeType, base64 } = extractGeneratedImageFromResponse(payload);
  const bytes = base64ToBytes(base64);
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const image = await loadImageFromObjectUrl(url);

  return {
    id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    url,
    prompt: options.prompt.trim(),
    model,
    source: 'ai',
    createdAt: Date.now(),
    image,
  };
}
