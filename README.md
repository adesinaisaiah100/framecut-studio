# FrameCut Studio

Creator video production suite for full-screen, cutout-crop, and screen + floating cutout recording with real-time WebGL2 natural background blending and AI virtual studio generation.

**Live App**: https://adesinaisaiah100.github.io/framecut-studio/

## Features

- **Natural Background Blending (WebGL2)**: Temporal anti-flicker + joint bilateral edge refinement, half-res optical bokeh, Hollywood light wrap, edge spill suppression, skin-safe ambient color & exposure matching, and unified optical sensor grain.
- **Capture & Framing Modes**: Studio Cam, Screen + Floating Cutout Presenter (silhouette, rounded card, or circle), Full Screen, and interactive Cutout Crop (`16:9`, `9:16`, `1:1`, `4:5`, Custom).
- **AI Virtual Sets**: Built-in Studio Neural Scene Synthesizer (instant, zero API keys) plus optional OpenAI Images / Google Gemini Imagen 3 / custom endpoint support, curated photorealistic sets, optical blur, chroma key, and custom image/video uploads.
- **Creator Console**: Web Audio API Voice Polish (80Hz high-pass + broadcast compressor), live VU meter, on-stage Teleprompter (excluded from recording), chapter highlight markers (`M`), IndexedDB Takes Library, In/Out trimming, WebM download, and FFmpeg H.264 MP4 export when running the local/hosted backend.

## Local Full-Stack Development (with FFmpeg MP4 Export)

```bash
npm install
npm run dev
```

Frontend runs on `http://localhost:5173` and Express/FFmpeg API runs on `http://localhost:3001`.
