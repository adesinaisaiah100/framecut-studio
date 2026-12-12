import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InspectorPanel } from './components/InspectorPanel';
import { SettingsModal } from './components/SettingsModal';
import { StageCanvas } from './components/StageCanvas';
import { TakesLibraryModal } from './components/TakesLibraryModal';
import { TopBar } from './components/TopBar';
import { TransportDock } from './components/TransportDock';
import { AudioMixer } from './engine/AudioMixer';
import { DemoFeedController } from './engine/DemoFeed';
import { SegmentationEngine, type MaskResult } from './engine/SegmentationEngine';
import { synthesizeStudioBackground } from './engine/StudioSceneGenerator';
import { deleteTake, loadAllTakes, saveTake } from './engine/TakesStorage';
import { WebGLCompositor } from './engine/WebGLCompositor';
import {
  DEFAULT_BLEND_SETTINGS,
  PRESET_BACKGROUNDS,
  type AIProviderConfig,
  type AmbientLightSample,
  type AspectPreset,
  type AudioSettings,
  type BackgroundItem,
  type BlendSettings,
  type CaptureMode,
  type ChapterMarker,
  type CropRect,
  type PresenterLayout,
  type RecordedTake,
  type RecordingSettings,
  type TeleprompterSettings,
} from './types/studio';
import {
  computeCropForAspect,
  getOutputDimensions,
  getStageDimensions,
} from './utils/framing';

const AI_CONFIG_KEY = 'framecut-ai-provider-v1';

const DEFAULT_SCRIPT = `Welcome to FrameCut Studio — your all-in-one creator production suite.

Notice how the background blends naturally around hair and shoulders without any harsh sticker outline.

That's our real-time WebGL2 light-wrap and ambient color matching engine automatically harmonizing your lighting with the virtual studio set.

Switch between Full Screen, Screen + Cutout Presenter, or 9:16 Reels framing anytime — and export crisp H.264 MP4s in one click.`;

function loadSavedAIConfig(): AIProviderConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      return {
        provider: 'studio',
        apiKey: '',
        customEndpoint: '',
        customModel: '',
        ...JSON.parse(raw),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    provider: 'studio',
    apiKey: '',
    customEndpoint: '',
    customModel: '',
  };
}

export default function App() {
  // Modes & framing
  const [captureMode, setCaptureMode] = useState<CaptureMode>('camera');
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('16:9');
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [presenterLayout, setPresenterLayout] = useState<PresenterLayout>({
    x: 0.82,
    y: 0.72,
    scale: 0.44,
    shape: 'silhouette',
    shadow: true,
  });

  // Backgrounds & Natural Blend Engine
  const [backgrounds, setBackgrounds] = useState<BackgroundItem[]>(PRESET_BACKGROUNDS);
  const [activeBgId, setActiveBgId] = useState<string>('preset-loft');
  const [blend, setBlend] = useState<BlendSettings>({
    ...DEFAULT_BLEND_SETTINGS,
    ...PRESET_BACKGROUNDS[0].recommendedBlend,
  });
  const [ambientLight, setAmbientLight] = useState<AmbientLightSample>({
    r: 0.56,
    g: 0.51,
    b: 0.44,
    luma: 0.52,
    kelvin: 4400,
  });

  // Compare wiper
  const [compareSplit, setCompareSplit] = useState<number | null>(null);

  // Sources
  const [isLiveCamera, setIsLiveCamera] = useState(false);
  const [isScreenShared, setIsScreenShared] = useState(false);
  const [segEngineLabel, setSegEngineLabel] = useState('Loading AI Matte…');

  // Audio
  const [audioSettings, setAudioSettings] = useState<AudioSettings>({
    muted: false,
    gain: 1.0,
    voicePolish: true,
    includeSystemAudio: true,
    selectedDeviceId: '',
  });
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioLevel, setAudioLevel] = useState(0);

  // Recording
  const [recordingSettings, setRecordingSettings] = useState<RecordingSettings>({
    resolution: '720p',
    fps: 30,
    countdownSeconds: 3,
    mirrorCamera: false,
    bitrateMbps: 12,
  });
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [countdownValue, setCountdownValue] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Teleprompter
  const [teleprompter, setTeleprompter] = useState<TeleprompterSettings>({
    enabled: false,
    playing: false,
    speed: 32,
    fontSize: 22,
    opacity: 0.72,
    script: DEFAULT_SCRIPT,
  });

  // AI Generation & Modals
  const [aiConfig, setAiConfig] = useState<AIProviderConfig>(loadSavedAIConfig);
  const [isGeneratingAI, setIsGeneratingAI] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [takes, setTakes] = useState<RecordedTake[]>([]);
  const [showTakesModal, setShowTakesModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [ffmpegStatus, setFfmpegStatus] = useState({ available: false, version: '' });
  const [toast, setToast] = useState<string | null>(null);

  // Imperative refs for real-time 60fps loop
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const bgMediaRef = useRef<HTMLImageElement | HTMLVideoElement | null>(null);

  const compositorRef = useRef<WebGLCompositor | null>(null);
  const segEngineRef = useRef<SegmentationEngine | null>(null);
  const demoFeedRef = useRef<DemoFeedController | null>(null);
  const audioMixerRef = useRef<AudioMixer | null>(null);
  const lastMaskRef = useRef<MaskResult | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recStartMsRef = useRef(0);
  const recPausedAccumMsRef = useRef(0);
  const recPauseStartMsRef = useRef(0);
  const activeMarkersRef = useRef<ChapterMarker[]>([]);
  const camStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  const activeBackground = useMemo(
    () => backgrounds.find((b) => b.id === activeBgId) ?? null,
    [backgrounds, activeBgId],
  );

  const outputDims = useMemo(
    () => getOutputDimensions(recordingSettings.resolution, cropRect),
    [recordingSettings.resolution, cropRect],
  );

  // Latest state snapshot ref for zero-rebind animation loop
  const stateRef = useRef({
    captureMode,
    activeBackground,
    blend,
    mirrorCamera: recordingSettings.mirrorCamera,
    presenterLayout,
    cropRect,
    compareSplit,
    isLiveCamera,
    isScreenShared,
    isRecording,
    isPaused,
  });

  useEffect(() => {
    stateRef.current = {
      captureMode,
      activeBackground,
      blend,
      mirrorCamera: recordingSettings.mirrorCamera,
      presenterLayout,
      cropRect,
      compareSplit,
      isLiveCamera,
      isScreenShared,
      isRecording,
      isPaused,
    };
  }, [
    captureMode,
    activeBackground,
    blend,
    recordingSettings.mirrorCamera,
    presenterLayout,
    cropRect,
    compareSplit,
    isLiveCamera,
    isScreenShared,
    isRecording,
    isPaused,
  ]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Load persisted takes & check backend health
  useEffect(() => {
    loadAllTakes().then(setTakes);
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ffmpeg) setFfmpegStatus(data.ffmpeg);
      })
      .catch(() => {});

    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((devices) => {
        setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
      })
      .catch(() => {});
  }, []);

  // Keep background media element synced with activeBackground
  useEffect(() => {
    if (!activeBackground || !activeBackground.src) {
      bgMediaRef.current = null;
      return;
    }

    if (activeBackground.isVideo) {
      const vid = document.createElement('video');
      vid.src = activeBackground.src;
      vid.loop = true;
      vid.muted = true;
      vid.playsInline = true;
      vid.crossOrigin = 'anonymous';
      vid.play().catch(() => {});
      bgMediaRef.current = vid;
      return () => {
        vid.pause();
        vid.src = '';
      };
    }

    const img = new Image();
    if (/^https?:\/\//i.test(activeBackground.src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      bgMediaRef.current = img;
    };
    img.src = activeBackground.src;
  }, [activeBackground]);

  // Keep AudioMixer synced with settings
  useEffect(() => {
    audioMixerRef.current?.updateSettings({
      muted: audioSettings.muted,
      gain: audioSettings.gain,
      voicePolish: audioSettings.voicePolish,
    });
  }, [audioSettings.muted, audioSettings.gain, audioSettings.voicePolish]);

  // Keep WebGL compositor & record canvas sized to resolution + crop
  useEffect(() => {
    const stage = getStageDimensions(recordingSettings.resolution);
    compositorRef.current?.resize(stage.width, stage.height);
    if (recordCanvasRef.current) {
      recordCanvasRef.current.width = outputDims.width;
      recordCanvasRef.current.height = outputDims.height;
    }
  }, [recordingSettings.resolution, outputDims.width, outputDims.height]);

  // Core Frame-Paced Engine Boot & Render Loop
  useEffect(() => {
    const stage = getStageDimensions(recordingSettings.resolution);
    const compositor = new WebGLCompositor(stage.width, stage.height);
    const segEngine = new SegmentationEngine();
    const demoFeed = new DemoFeedController();
    const audioMixer = new AudioMixer();

    compositorRef.current = compositor;
    segEngineRef.current = segEngine;
    demoFeedRef.current = demoFeed;
    audioMixerRef.current = audioMixer;

    const recCanvas = document.createElement('canvas');
    recCanvas.width = outputDims.width;
    recCanvas.height = outputDims.height;
    recordCanvasRef.current = recCanvas;

    let alive = true;
    segEngine.init().then(() => {
      if (!alive) return;
      const modeMap = {
        'mediapipe-gpu': 'MediaPipe GPU Matte',
        'mediapipe-cpu': 'MediaPipe CPU Matte',
        fallback: 'Adaptive Matte Engine',
      };
      setSegEngineLabel(modeMap[segEngine.mode]);
    });

    let rafId = 0;
    let frameIdx = 0;
    let lastRenderMs = 0;

    const loop = (nowMs: number) => {
      if (!alive) return;
      rafId = requestAnimationFrame(loop);

      // Pace rendering cleanly (~30fps max budget unless live camera at 60fps) to keep UI responsive
      const minInterval = stateRef.current.isLiveCamera ? 16 : 33;
      if (nowMs - lastRenderMs < minInterval) return;
      lastRenderMs = nowMs;

      frameIdx++;
      const s = stateRef.current;
      const timeSec = nowMs / 1000;

      // Update synthetic demo feeds if active
      if (!s.isLiveCamera) {
        demoFeed.updatePresenterFrame(timeSec);
      }
      if (!s.isScreenShared && (s.captureMode === 'screen' || s.captureMode === 'screen-cutout')) {
        demoFeed.updateScreenFrame(timeSec);
      }

      const fgSource: HTMLVideoElement | HTMLCanvasElement | null =
        s.isLiveCamera && camVideoRef.current && camVideoRef.current.readyState >= 2
          ? camVideoRef.current
          : demoFeed.getPresenterCanvas();

      const screenSource: HTMLVideoElement | HTMLCanvasElement | null =
        s.isScreenShared && screenVideoRef.current && screenVideoRef.current.readyState >= 2
          ? screenVideoRef.current
          : demoFeed.getScreenCanvas();

      const needsMask =
        s.captureMode === 'screen-cutout' ||
        (s.captureMode !== 'screen' && Boolean(s.activeBackground && s.activeBackground.kind !== 'none'));

      // Run MediaPipe segmentation smoothly (adaptive stride keeps main thread snappy)
      const segStride = s.isLiveCamera ? (segEngine.mode === 'mediapipe-gpu' ? 1 : 2) : 3;
      if (needsMask && fgSource && (frameIdx % segStride === 0 || !lastMaskRef.current)) {
        const res = segEngine.segment(fgSource, nowMs);
        if (res) lastMaskRef.current = res;
      }

      const previewCanvas = previewCanvasRef.current;
      if (previewCanvas) {
        compositor.render(
          {
            captureMode: s.captureMode,
            fgSource,
            screenSource,
            bgKind: s.activeBackground?.kind ?? 'none',
            bgMedia: bgMediaRef.current,
            bgColor: s.activeBackground?.color ?? '#00b140',
            maskData: lastMaskRef.current?.data ?? null,
            maskWidth: lastMaskRef.current?.width ?? 0,
            maskHeight: lastMaskRef.current?.height ?? 0,
            blend: s.blend,
            mirrorCamera: s.mirrorCamera,
            presenterLayout: s.presenterLayout,
            cropRect: s.cropRect,
            compareSplit: s.compareSplit,
            timeSec,
          },
          previewCanvas,
          s.isRecording ? recordCanvasRef.current : null,
        );
      }

      // Sync UI telemetry at ~5Hz to avoid excessive React re-renders
      if (frameIdx % 6 === 0) {
        const amb = compositor.getAmbientLight();
        setAmbientLight({ ...amb });

        const realLevel = audioMixer.getLevel();
        if (s.isLiveCamera) {
          setAudioLevel(realLevel);
        } else {
          const demoPulse = Math.max(
            0,
            0.22 + Math.sin(timeSec * 4.5) * 0.14 + Math.sin(timeSec * 11.3) * 0.08,
          );
          setAudioLevel(realLevel > 0.01 ? realLevel : demoPulse);
        }

        if (s.isRecording && !s.isPaused) {
          const elapsed =
            (performance.now() - recStartMsRef.current - recPausedAccumMsRef.current) / 1000;
          setElapsedSec(Math.max(0, elapsed));
        }
      }
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      compositor.dispose();
      segEngine.dispose();
      audioMixer.dispose();
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Connect / Disconnect Live Webcam + Mic
  const handleToggleCameraSource = useCallback(async () => {
    if (isLiveCamera) {
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
      audioMixerRef.current?.setMicStream(null);
      setIsLiveCamera(false);
      showToast('Switched to Studio Demo Presenter feed');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: audioSettings.selectedDeviceId
          ? { deviceId: { exact: audioSettings.selectedDeviceId } }
          : true,
      });

      camStreamRef.current = stream;
      if (!camVideoRef.current) {
        camVideoRef.current = document.createElement('video');
        camVideoRef.current.muted = true;
        camVideoRef.current.playsInline = true;
      }
      camVideoRef.current.srcObject = stream;
      await camVideoRef.current.play();

      audioMixerRef.current?.setMicStream(stream);
      setIsLiveCamera(true);
      showToast('Live webcam & studio mic connected');

      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
    } catch {
      showToast('No webcam accessible here — continuing with Studio Demo Presenter');
    }
  }, [audioSettings.selectedDeviceId, isLiveCamera, showToast]);

  // Share OS Screen
  const handleStartScreenShare = useCallback(async () => {
    if (isScreenShared) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      audioMixerRef.current?.setSystemStream(null);
      setIsScreenShared(false);
      showToast('Stopped screen share — showing Demo Keynote Deck');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: audioSettings.includeSystemAudio,
      });
      screenStreamRef.current = stream;
      if (!screenVideoRef.current) {
        screenVideoRef.current = document.createElement('video');
        screenVideoRef.current.muted = true;
        screenVideoRef.current.playsInline = true;
      }
      screenVideoRef.current.srcObject = stream;
      await screenVideoRef.current.play();
      audioMixerRef.current?.setSystemStream(stream);
      setIsScreenShared(true);

      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        setIsScreenShared(false);
        audioMixerRef.current?.setSystemStream(null);
      });
      showToast('Live screen capture active');
    } catch {
      showToast('Screen share canceled — using interactive Demo Deck');
    }
  }, [audioSettings.includeSystemAudio, isScreenShared, showToast]);

  // Mode change handler
  const handleModeChange = useCallback((mode: CaptureMode) => {
    setCaptureMode(mode);
    if (mode === 'cutout-crop' && aspectPreset === '16:9') {
      setAspectPreset('custom');
      setCropRect(computeCropForAspect('custom'));
    }
    if (mode === 'screen') {
      setCompareSplit(null);
    }
  }, [aspectPreset]);

  // Aspect preset change handler
  const handleAspectChange = useCallback((preset: AspectPreset) => {
    setAspectPreset(preset);
    setCropRect((prev) => computeCropForAspect(preset, prev));
  }, []);

  // Select virtual background + apply its tailored natural blend preset
  const handleSelectBackground = useCallback((item: BackgroundItem) => {
    setActiveBgId(item.id);
    if (item.recommendedBlend) {
      setBlend((prev) => ({ ...prev, ...item.recommendedBlend }));
    }
  }, []);

  // Auto-Harmonize natural blend for the current background
  const handleAutoBlend = useCallback(() => {
    if (activeBackground?.recommendedBlend) {
      setBlend({ ...DEFAULT_BLEND_SETTINGS, ...activeBackground.recommendedBlend });
    } else {
      setBlend({ ...DEFAULT_BLEND_SETTINGS });
    }
    showToast('Natural Light Wrap & Ambient Color Match harmonized');
  }, [activeBackground, showToast]);

  // Custom Background Upload (image or looping video)
  const handleUploadBackground = useCallback((file: File) => {
    const isVideo = file.type.startsWith('video/');
    const url = URL.createObjectURL(file);
    const newItem: BackgroundItem = {
      id: `upload-${Date.now()}`,
      name: file.name.replace(/\.[^.]+$/, '').slice(0, 22),
      kind: 'upload',
      src: url,
      isVideo,
      createdAt: Date.now(),
      recommendedBlend: {
        lightWrap: 0.62,
        colorMatch: 0.56,
        bgBokeh: isVideo ? 0.15 : 0.28,
        spillSuppression: 0.7,
        filmGrain: 0.16,
      },
    };
    setBackgrounds((prev) => [newItem, ...prev]);
    handleSelectBackground(newItem);
    showToast(`Applied custom ${isVideo ? 'video' : 'image'} backdrop`);
  }, [handleSelectBackground, showToast]);

  // AI Background Generation (instant client-side Studio Synthesizer, or OpenAI/Gemini via API)
  const handleGenerateAIBackground = useCallback(
    async (prompt: string, style: string, lighting: string) => {
      setIsGeneratingAI(true);
      setAiError(null);
      try {
        const shortTitle =
          prompt
            .split(/\s+/)
            .slice(0, 3)
            .join(' ')
            .replace(/[,.;:]+$/, '') || 'AI Studio Set';

        if (aiConfig.provider === 'studio') {
          const synth = synthesizeStudioBackground(prompt, style, lighting);
          const aiItem: BackgroundItem = {
            id: `ai-${Date.now()}`,
            name: `AI · ${shortTitle}`,
            kind: 'ai',
            src: synth.dataUrl,
            prompt,
            lightingTemp: synth.lightingTemp,
            recommendedBlend: synth.recommendedBlend,
            createdAt: Date.now(),
          };
          setBackgrounds((prev) => [aiItem, ...prev]);
          handleSelectBackground(aiItem);
          showToast('AI background generated & auto-blended');
          return;
        }

        const res = await fetch('/api/ai/generate-background', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            style,
            lighting,
            provider: aiConfig.provider,
            apiKey: aiConfig.apiKey,
            customEndpoint: aiConfig.customEndpoint,
            customModel: aiConfig.customModel,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'AI generation failed');
        }

        let dataUrl = '';
        let lightingTemp = '4200K Studio Key';
        let recommendedBlend: Partial<BlendSettings> = {
          lightWrap: 0.65,
          colorMatch: 0.58,
          bgBokeh: 0.26,
          spillSuppression: 0.7,
          filmGrain: 0.16,
        };

        if (data.mode === 'image' && data.dataUrl) {
          dataUrl = data.dataUrl;
          lightingTemp = `${aiConfig.provider.toUpperCase()} AI Set`;
        } else {
          const synth = synthesizeStudioBackground(prompt, style, lighting);
          dataUrl = synth.dataUrl;
          lightingTemp = synth.lightingTemp;
          recommendedBlend = synth.recommendedBlend;
        }

        const aiItem: BackgroundItem = {
          id: `ai-${Date.now()}`,
          name: `AI · ${shortTitle}`,
          kind: 'ai',
          src: dataUrl,
          prompt,
          lightingTemp,
          recommendedBlend,
          createdAt: Date.now(),
        };

        setBackgrounds((prev) => [aiItem, ...prev]);
        handleSelectBackground(aiItem);
        showToast('AI background generated & auto-blended');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Generation error';
        setAiError(msg);
      } finally {
        setIsGeneratingAI(false);
      }
    },
    [aiConfig, handleSelectBackground, showToast],
  );

  // Start MediaRecorder on the exact cropped output canvas + mixed studio audio
  const beginRecordingNow = useCallback(() => {
    const recCanvas = recordCanvasRef.current;
    if (!recCanvas) return;

    const videoStream = recCanvas.captureStream(recordingSettings.fps);
    const mixedAudio = audioMixerRef.current?.getOutputStream();
    const combinedTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    if (mixedAudio && !audioSettings.muted) {
      combinedTracks.push(...mixedAudio.getAudioTracks());
    }
    const combinedStream = new MediaStream(combinedTracks);

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: recordingSettings.bitrateMbps * 1_000_000,
    });

    recordedChunksRef.current = [];
    activeMarkersRef.current = [];
    recStartMsRef.current = performance.now();
    recPausedAccumMsRef.current = 0;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const durationSec = Math.max(
        0.5,
        (performance.now() - recStartMsRef.current - recPausedAccumMsRef.current) / 1000,
      );
      const blob = new Blob(recordedChunksRef.current, { type: mimeType });
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = 320;
      thumbCanvas.height = Math.max(180, Math.round(320 * (recCanvas.height / recCanvas.width)));
      const tCtx = thumbCanvas.getContext('2d');
      tCtx?.drawImage(recCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);

      const newTake: RecordedTake = {
        id: `take-${Date.now()}`,
        title: `Take ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${aspectPreset})`,
        createdAt: Date.now(),
        durationSec,
        width: recCanvas.width,
        height: recCanvas.height,
        aspectPreset,
        captureMode,
        mimeType,
        sizeBytes: blob.size,
        thumbnailDataUrl: thumbCanvas.toDataURL('image/jpeg', 0.8),
        markers: [...activeMarkersRef.current],
        trimStartSec: 0,
        trimEndSec: durationSec,
        blob,
      };

      await saveTake(newTake).catch(() => {});
      setTakes((prev) => [newTake, ...prev]);
      setIsRecording(false);
      setIsPaused(false);
      setElapsedSec(0);
      showToast('Take saved to Takes Library');
    };

    mediaRecorderRef.current = recorder;
    recorder.start(250);
    setIsRecording(true);
    setIsPaused(false);
    setElapsedSec(0);
  }, [
    aspectPreset,
    audioSettings.muted,
    captureMode,
    recordingSettings.bitrateMbps,
    recordingSettings.fps,
    showToast,
  ]);

  const handleToggleRecord = useCallback(() => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      return;
    }

    const secs = recordingSettings.countdownSeconds;
    if (secs === 0) {
      beginRecordingNow();
      return;
    }

    setCountdownValue(secs);
    let remaining = secs;
    const interval = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(interval);
        setCountdownValue(null);
        beginRecordingNow();
      } else {
        setCountdownValue(remaining);
      }
    }, 1000);
  }, [beginRecordingNow, isRecording, recordingSettings.countdownSeconds]);

  const handleTogglePause = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || !isRecording) return;
    if (isPaused) {
      rec.resume();
      recPausedAccumMsRef.current += performance.now() - recPauseStartMsRef.current;
      setIsPaused(false);
    } else {
      rec.pause();
      recPauseStartMsRef.current = performance.now();
      setIsPaused(true);
    }
  }, [isPaused, isRecording]);

  const handleAddMarker = useCallback(() => {
    if (!isRecording) return;
    const marker: ChapterMarker = {
      id: `m-${Date.now()}`,
      timeSec: elapsedSec,
      label: `Highlight ${activeMarkersRef.current.length + 1}`,
    };
    activeMarkersRef.current.push(marker);
    showToast(`Dropped marker: ${marker.label}`);
  }, [elapsedSec, isRecording, showToast]);

  const handleCaptureSnapshot = useCallback(() => {
    const src = previewCanvasRef.current;
    if (!src) return;
    const out = document.createElement('canvas');
    out.width = outputDims.width;
    out.height = outputDims.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(
      src,
      Math.round(cropRect.x * src.width),
      Math.round(cropRect.y * src.height),
      Math.max(2, Math.round(cropRect.w * src.width)),
      Math.max(2, Math.round(cropRect.h * src.height)),
      0,
      0,
      out.width,
      out.height,
    );
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `framecut-still-${Date.now()}.png`;
    a.click();
    showToast('Saved high-res PNG still frame');
  }, [cropRect, outputDims.height, outputDims.width, showToast]);

  // Keyboard shortcuts (M for chapter marker while recording)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'm' && isRecording) {
        handleAddMarker();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleAddMarker, isRecording]);

  const handleUpdateAIConfig = useCallback((patch: Partial<AIProviderConfig>) => {
    setAiConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleDeleteTake = useCallback(async (id: string) => {
    await deleteTake(id).catch(() => {});
    setTakes((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleUpdateTake = useCallback(async (take: RecordedTake) => {
    await saveTake(take).catch(() => {});
    setTakes((prev) => prev.map((t) => (t.id === take.id ? take : t)));
  }, []);

  return (
    <div className="studio-shell">
      <TopBar
        captureMode={captureMode}
        onChangeMode={handleModeChange}
        isLiveCamera={isLiveCamera}
        isScreenShared={isScreenShared}
        onToggleCameraSource={handleToggleCameraSource}
        onStartScreenShare={handleStartScreenShare}
        compareEnabled={compareSplit !== null}
        onToggleCompare={() =>
          setCompareSplit((prev) => (prev === null ? 0.5 : null))
        }
        teleprompterEnabled={teleprompter.enabled}
        onToggleTeleprompter={() =>
          setTeleprompter((prev) => ({ ...prev, enabled: !prev.enabled }))
        }
        takesCount={takes.length}
        onOpenTakes={() => setShowTakesModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      <main className="studio-workspace">
        <div className="stage-column">
          <StageCanvas
            previewCanvasRef={previewCanvasRef}
            captureMode={captureMode}
            aspectPreset={aspectPreset}
            cropRect={cropRect}
            onChangeCrop={(next) => {
              setCropRect(next);
              if (aspectPreset !== 'custom' && captureMode === 'cutout-crop') {
                setAspectPreset('custom');
              }
            }}
            presenterLayout={presenterLayout}
            onChangePresenterLayout={(patch) =>
              setPresenterLayout((prev) => ({ ...prev, ...patch }))
            }
            compareSplit={compareSplit}
            onChangeCompareSplit={setCompareSplit}
            isRecording={isRecording}
            isPaused={isPaused}
            elapsedSec={elapsedSec}
            countdownValue={countdownValue}
            outputDims={outputDims}
            fps={recordingSettings.fps}
            segmentationEngineLabel={segEngineLabel}
            teleprompter={teleprompter}
            onUpdateTeleprompter={(patch) =>
              setTeleprompter((prev) => ({ ...prev, ...patch }))
            }
          />

          <TransportDock
            isRecording={isRecording}
            isPaused={isPaused}
            isCountingDown={countdownValue !== null}
            audioLevel={audioLevel}
            audioSettings={audioSettings}
            onUpdateAudio={(patch) =>
              setAudioSettings((prev) => ({ ...prev, ...patch }))
            }
            aspectPreset={aspectPreset}
            onChangeAspect={handleAspectChange}
            recordingSettings={recordingSettings}
            onUpdateRecording={(patch) =>
              setRecordingSettings((prev) => ({ ...prev, ...patch }))
            }
            onToggleRecord={handleToggleRecord}
            onTogglePause={handleTogglePause}
            onAddMarker={handleAddMarker}
            onCaptureSnapshot={handleCaptureSnapshot}
          />
        </div>

        <InspectorPanel
          captureMode={captureMode}
          backgrounds={backgrounds}
          activeBackgroundId={activeBgId}
          onSelectBackground={handleSelectBackground}
          onClearBackground={() => setActiveBgId('none')}
          onUploadBackground={handleUploadBackground}
          onGenerateAIBackground={handleGenerateAIBackground}
          isGeneratingAI={isGeneratingAI}
          aiError={aiError}
          aiConfig={aiConfig}
          blend={blend}
          onUpdateBlend={(patch) => setBlend((prev) => ({ ...prev, ...patch }))}
          onAutoBlend={handleAutoBlend}
          ambientLight={ambientLight}
          presenterLayout={presenterLayout}
          onUpdatePresenterLayout={(patch) =>
            setPresenterLayout((prev) => ({ ...prev, ...patch }))
          }
          recordingSettings={recordingSettings}
          onUpdateRecording={(patch) =>
            setRecordingSettings((prev) => ({ ...prev, ...patch }))
          }
          audioSettings={audioSettings}
          audioDevices={audioDevices}
          onUpdateAudio={(patch) =>
            setAudioSettings((prev) => ({ ...prev, ...patch }))
          }
          teleprompter={teleprompter}
          onUpdateTeleprompter={(patch) =>
            setTeleprompter((prev) => ({ ...prev, ...patch }))
          }
        />
      </main>

      {showTakesModal && (
        <TakesLibraryModal
          takes={takes}
          ffmpegAvailable={ffmpegStatus.available}
          onClose={() => setShowTakesModal(false)}
          onDeleteTake={handleDeleteTake}
          onUpdateTake={handleUpdateTake}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          aiConfig={aiConfig}
          onUpdateAIConfig={handleUpdateAIConfig}
          ffmpegStatus={ffmpegStatus}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
}
