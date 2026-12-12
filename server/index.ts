import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const app = express();
const PORT = Number(process.env.PORT ?? 3001);

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const upload = multer({
  dest: path.join(os.tmpdir(), 'framecut-uploads'),
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});

async function checkFfmpeg(): Promise<{ available: boolean; version: string }> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version']);
    const firstLine = stdout.split('\n')[0]?.trim() ?? 'ffmpeg';
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: '' };
  }
}

app.get('/api/health', async (_req, res) => {
  const ffmpeg = await checkFfmpeg();
  res.json({
    ok: true,
    service: 'framecut-studio-api',
    ffmpeg,
    envProviders: {
      openai: Boolean(process.env.OPENAI_API_KEY),
      gemini: Boolean(process.env.GEMINI_API_KEY),
    },
  });
});

interface GenerateBgBody {
  prompt?: string;
  style?: string;
  lighting?: string;
  provider?: 'studio' | 'openai' | 'gemini' | 'custom';
  apiKey?: string;
  customEndpoint?: string;
  customModel?: string;
}

/**
 * Generates an AI virtual background via OpenAI Images, Google Gemini Imagen,
 * a custom OpenAI-compatible image endpoint, or returns an analyzed recipe for
 * the local high-res Studio Neural Scene Synthesizer when no external key is set.
 */
app.post('/api/ai/generate-background', async (req, res) => {
  const body = (req.body ?? {}) as GenerateBgBody;
  const prompt = (body.prompt ?? '').trim();
  const style = (body.style ?? 'architectural').trim();
  const lighting = (body.lighting ?? 'warm-daylight').trim();
  const provider = body.provider ?? 'studio';

  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  const enrichedPrompt = [
    `Photorealistic virtual studio backdrop for a video presenter: ${prompt}.`,
    `Style: ${style}. Lighting: ${lighting}.`,
    'Shot on 50mm f/1.8 cinema lens with gentle natural background depth-of-field bokeh,',
    'balanced empty foreground space for a seated person, realistic ambient light, editorial color grading,',
    'no people, no text, no watermarks.',
  ].join(' ');

  try {
    if (provider === 'openai') {
      const apiKey = body.apiKey?.trim() || process.env.OPENAI_API_KEY;
      if (!apiKey) {
        res.status(400).json({
          error: 'OpenAI API key is missing. Add it in Studio Settings or switch to Studio Synthesizer.',
        });
        return;
      }

      const response = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'dall-e-3',
          prompt: enrichedPrompt,
          size: '1792x1024',
          response_format: 'b64_json',
          quality: 'standard',
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        res.status(response.status).json({ error: `OpenAI Images error: ${errText.slice(0, 300)}` });
        return;
      }

      const data = (await response.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      const first = data.data?.[0];
      if (first?.b64_json) {
        res.json({
          mode: 'image',
          dataUrl: `data:image/png;base64,${first.b64_json}`,
          provider: 'openai',
          enrichedPrompt,
        });
        return;
      }
      if (first?.url) {
        res.json({ mode: 'image', dataUrl: first.url, provider: 'openai', enrichedPrompt });
        return;
      }
      res.status(502).json({ error: 'OpenAI returned no image payload.' });
      return;
    }

    if (provider === 'gemini') {
      const apiKey = body.apiKey?.trim() || process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(400).json({
          error: 'Gemini API key is missing. Add it in Studio Settings or switch to Studio Synthesizer.',
        });
        return;
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: enrichedPrompt }],
          parameters: { sampleCount: 1, aspectRatio: '16:9' },
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        res.status(response.status).json({ error: `Gemini Imagen error: ${errText.slice(0, 300)}` });
        return;
      }

      const data = (await response.json()) as {
        predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
      };
      const pred = data.predictions?.[0];
      if (pred?.bytesBase64Encoded) {
        const mime = pred.mimeType || 'image/png';
        res.json({
          mode: 'image',
          dataUrl: `data:${mime};base64,${pred.bytesBase64Encoded}`,
          provider: 'gemini',
          enrichedPrompt,
        });
        return;
      }
      res.status(502).json({ error: 'Gemini Imagen returned no image payload.' });
      return;
    }

    if (provider === 'custom') {
      const endpoint = body.customEndpoint?.trim();
      const apiKey = body.apiKey?.trim();
      if (!endpoint) {
        res.status(400).json({ error: 'Custom endpoint URL is required.' });
        return;
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: body.customModel?.trim() || 'default',
          prompt: enrichedPrompt,
          size: '1792x1024',
          response_format: 'b64_json',
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        res.status(response.status).json({ error: `Custom provider error: ${errText.slice(0, 300)}` });
        return;
      }
      const data = (await response.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      const first = data.data?.[0];
      if (first?.b64_json) {
        res.json({
          mode: 'image',
          dataUrl: `data:image/png;base64,${first.b64_json}`,
          provider: 'custom',
          enrichedPrompt,
        });
        return;
      }
      if (first?.url) {
        res.json({ mode: 'image', dataUrl: first.url, provider: 'custom', enrichedPrompt });
        return;
      }
      res.status(502).json({ error: 'Custom endpoint returned no image payload.' });
      return;
    }

    // Default: Instant Studio Neural Scene Synthesizer (zero API key required)
    res.json({
      mode: 'synthesize',
      provider: 'studio',
      prompt,
      style,
      lighting,
      enrichedPrompt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected server error';
    res.status(500).json({ error: message });
  }
});

/**
 * Transcodes & optionally trims a browser WebM recording into a broadcast-compatible
 * H.264 + AAC MP4 file with +faststart via FFmpeg.
 */
app.post('/api/export/mp4', upload.single('video'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Missing video upload.' });
    return;
  }

  const trimStart = Math.max(0, Number(req.body?.trimStart ?? 0) || 0);
  const trimEnd = Number(req.body?.trimEnd ?? 0) || 0;
  const outputPath = path.join(os.tmpdir(), `framecut-export-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);

  const args: string[] = ['-y'];
  if (trimStart > 0) {
    args.push('-ss', trimStart.toFixed(3));
  }
  args.push('-i', file.path);
  if (trimEnd > trimStart) {
    args.push('-t', (trimEnd - trimStart).toFixed(3));
  }

  // Ensure even dimensions for yuv420p H.264 compatibility across all social platforms
  args.push(
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '19',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    outputPath,
  );

  try {
    await execFileAsync('ffmpeg', args, { timeout: 120_000 });
    const mp4Buffer = await fs.readFile(outputPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'attachment; filename="framecut-export.mp4"');
    res.send(mp4Buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'FFmpeg export failed';
    res.status(500).json({ error: message });
  } finally {
    await fs.unlink(file.path).catch(() => {});
    await fs.unlink(outputPath).catch(() => {});
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[FrameCut Studio API] listening on http://127.0.0.1:${PORT}`);
});
