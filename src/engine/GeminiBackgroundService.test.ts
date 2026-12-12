// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  buildBackgroundPrompt,
  buildGenerateContentRequest,
  clearGeminiApiKey,
  extractGeneratedImageFromResponse,
  GEMINI_IMAGE_MODELS,
  generateSceneMatchedBackground,
  loadGeminiApiKey,
  saveGeminiApiKey,
} from './GeminiBackgroundService';

describe('GeminiBackgroundService', () => {
  it('defines the expected Nano Banana model fallback order', () => {
    expect(GEMINI_IMAGE_MODELS).toEqual([
      'gemini-nano-banana-3',
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-image',
    ]);
  });

  it('builds Nano Banana 3 request with OPAQUE background, camera inlineData, and no maxOutputTokens', () => {
    const req = buildGenerateContentRequest({
      model: 'gemini-nano-banana-3',
      prompt: 'warm architectural timber studio',
      cameraFrameBase64: 'ZmFrZV9qcGVnX2J5dGVz',
    });

    expect(req.endpoint).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
    );
    expect(req.body.generationConfig.responseModalities).toEqual(['IMAGE']);
    expect(req.body.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'MINIMAL',
    });
    expect(req.body.generationConfig.imageConfig).toEqual({
      aspectRatio: '16:9',
      imageSize: '2K',
      background: 'OPAQUE',
    });
    expect('maxOutputTokens' in req.body.generationConfig).toBe(false);

    const parts = req.body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({
      inlineData: {
        mimeType: 'image/jpeg',
        data: 'ZmFrZV9qcGVnX2J5dGVz',
      },
    });
    expect('text' in parts[1] ? parts[1].text : '').toMatch(/eye-level camera angle/i);
    expect('text' in parts[1] ? parts[1].text : '').toMatch(/key-light direction/i);
    expect('text' in parts[1] ? parts[1].text : '').toMatch(/NO people/i);
  });

  it('strips imageConfig.background for gemini-nano-banana-2.1 and gemini-3.1-flash-image', () => {
    for (const model of ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image'] as const) {
      const req = buildGenerateContentRequest({
        model,
        prompt: 'sunlit minimalist loft',
      });

      expect(req.body.generationConfig.imageConfig.background).toBeUndefined();
      expect('background' in req.body.generationConfig.imageConfig).toBe(false);
      expect('maxOutputTokens' in req.body.generationConfig).toBe(false);
      expect(req.body.contents[0].parts).toHaveLength(1);
    }
  });

  it('includes explicit empty-plate and perspective guidance in buildBackgroundPrompt', () => {
    const withCam = buildBackgroundPrompt('modern podcast studio', true);
    expect(withCam).toContain('modern podcast studio');
    expect(withCam).toMatch(/horizon line/i);
    expect(withCam).toMatch(/ambient color temperature/i);
    expect(withCam).toMatch(/NO text overlays/i);

    const withoutCam = buildBackgroundPrompt('modern podcast studio', false);
    expect(withoutCam).toContain('modern podcast studio');
    expect(withoutCam).toMatch(/NO people/i);
  });

  it('skips thought parts and extracts both camelCase inlineData and snake_case inline_data', () => {
    const camelResult = extractGeneratedImageFromResponse({
      candidates: [
        {
          content: {
            parts: [
              {
                thought: true,
                inlineData: { mimeType: 'image/png', data: 'SUdOT1JFX1RIT1VHSFQ=' },
              },
              {
                thought: false,
                inlineData: { mimeType: 'image/jpeg', data: 'UkVBTF9DQU1FTA==' },
              },
            ],
          },
        },
      ],
    });
    expect(camelResult).toEqual({
      mimeType: 'image/jpeg',
      base64: 'UkVBTF9DQU1FTA==',
    });

    const snakeResult = extractGeneratedImageFromResponse({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'Inspecting camera angle...' },
              {
                inline_data: { mime_type: 'image/webp', data: 'U05BS0VfQ0FTRQ==' },
              },
            ],
          },
        },
      ],
    });
    expect(snakeResult).toEqual({
      mimeType: 'image/webp',
      base64: 'U05BS0VfQ0FTRQ==',
    });
  });

  it('throws clear errors for safety blocks and missing candidates', () => {
    expect(() =>
      extractGeneratedImageFromResponse({
        promptFeedback: { blockReason: 'SAFETY', blockReasonMessage: 'Unsafe prompt' },
      }),
    ).toThrow(/safety filter.*SAFETY/i);

    expect(() =>
      extractGeneratedImageFromResponse({
        candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }],
      }),
    ).toThrow(/IMAGE_SAFETY/);

    expect(() => extractGeneratedImageFromResponse({ candidates: [] })).toThrow(
      /no image candidates/i,
    );
  });

  it('maps HTTP 403 billing/permission errors and HTTP 401 clearly', async () => {
    const fetch403 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: 'Caller does not have permission' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      generateSceneMatchedBackground({
        apiKey: 'AIzaTestKey',
        prompt: 'editorial study',
        fetchImpl: fetch403,
      }),
    ).rejects.toThrow(/403.*paid Gemini API tier/i);

    expect(fetch403).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': 'AIzaTestKey',
        },
      }),
    );

    const fetch401 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      generateSceneMatchedBackground({
        apiKey: 'bad-key',
        prompt: 'editorial study',
        fetchImpl: fetch401,
      }),
    ).rejects.toThrow(/401/);
  });

  it('persists and clears the Gemini API key in localStorage', () => {
    clearGeminiApiKey();
    expect(loadGeminiApiKey()).toBe('');

    saveGeminiApiKey('  AIza-demo-123  ');
    expect(loadGeminiApiKey()).toBe('AIza-demo-123');

    clearGeminiApiKey();
    expect(loadGeminiApiKey()).toBe('');
  });
});
