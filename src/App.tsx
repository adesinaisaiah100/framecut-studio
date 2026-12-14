import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackgroundPopover } from './components/BackgroundPopover';
import { FloatingDock, type DockOpenMenu } from './components/FloatingDock';
import { StageCanvas } from './components/StageCanvas';
import { TopBar } from './components/TopBar';
import { AudioMixer } from './engine/AudioMixer';
import {
  clearGeminiApiKey,
  generateSceneMatchedBackground,
  loadGeminiApiKey,
  revokeBackgroundPlate,
  saveGeminiApiKey,
} from './engine/GeminiBackgroundService';
import {
  getPreferredOutputFormat,
  RecorderController,
} from './engine/RecorderController';
import { SegmentationEngine } from './engine/SegmentationEngine';
import { WebGLCompositor } from './engine/WebGLCompositor';
import {
  DEFAULT_DEPTH_BLUR,
  DEFAULT_NATURAL_BLEND,
  DEFAULT_QUALITY_PRESET,
  getResolutionConfig,
  type AudioCaptureStatus,
  type BackgroundMode,
  type BackgroundPlate,
  type CaptureMode,
  type GeminiImageModel,
  type MediaDeviceSummary,
  type PermissionStateStatus,
  type PipCorner,
  type QualityPreset,
  type RecordedTake,
  type ResolutionPreset,
} from './types/studio';

const PIP_CORNERS: PipCorner[] = [
  'bottom-right',
  'bottom-left',
  'top-left',
  'top-right',
];

function isVideoReady(video: HTMLVideoElement | null): boolean {
  return Boolean(
    video &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0,
  );
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors
    }
  });
}

function classifyMediaError(err: unknown): {
  status: PermissionStateStatus;
  message: string;
} {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  ) {
    return {
      status: 'denied',
      message: 'Camera access was blocked by the browser.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      status: 'no-device',
      message: 'No camera device was detected.',
    };
  }
  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    name === 'AbortError'
  ) {
    return {
      status: 'busy',
      message: 'Camera is currently in use by another application.',
    };
  }
  return {
    status: 'error',
    message: msg || 'Unable to access camera hardware.',
  };
}

export default function App() {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const bgTriggerRef = useRef<HTMLButtonElement | null>(null);

  const compositorRef = useRef<WebGLCompositor | null>(null);
  const segmenterRef = useRef<SegmentationEngine | null>(null);
  const audioMixerRef = useRef<AudioMixer | null>(null);
  const recorderRef = useRef<RecorderController | null>(null);

  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const countdownTimersRef = useRef<number[]>([]);
  const mountedRef = useRef(true);

  const [captureMode, setCaptureMode] = useState<CaptureMode>('camera');
  const [quality, setQuality] = useState<QualityPreset>(DEFAULT_QUALITY_PRESET);
  const [resolution, setResolution] = useState<ResolutionPreset>('1080p');
  const [pipCorner, setPipCorner] = useState<PipCorner>('bottom-right');

  const [cameraPermission, setCameraPermission] =
    useState<PermissionStateStatus>('checking');
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(true);
  const [hasLiveCamera, setHasLiveCamera] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [screenShared, setScreenShared] = useState<boolean>(false);
  const [screenError, setScreenError] = useState<string | null>(null);

  const [audioDevices, setAudioDevices] = useState<MediaDeviceSummary[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceSummary[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');

  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [noiseFilterEnabled, setNoiseFilterEnabled] = useState<boolean>(true);
  const [mirrorPreview, setMirrorPreview] = useState<boolean>(true);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [audioStatus, setAudioStatus] = useState<AudioCaptureStatus>({
    micActive: false,
    micMuted: false,
    systemAudioActive: false,
  });

  const [bgMode, setBgMode] = useState<BackgroundMode>('off');
  const [blurStrength, setBlurStrength] = useState<number>(0.65);
  const [naturalBlend, setNaturalBlend] = useState<number>(DEFAULT_NATURAL_BLEND);
  const [depthBlur, setDepthBlur] = useState<number>(DEFAULT_DEPTH_BLUR);

  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [aiModel, setAiModel] = useState<GeminiImageModel>('gemini-nano-banana-3');
  const [apiKey, setApiKey] = useState<string>(() => loadGeminiApiKey());
  const [isGeneratingAi, setIsGeneratingAi] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [bgPlates, setBgPlates] = useState<BackgroundPlate[]>([]);
  const [activePlateId, setActivePlateId] = useState<string | null>(null);

  const [openMenu, setOpenMenu] = useState<DockOpenMenu>('none');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [reviewTake, setReviewTake] = useState<RecordedTake | null>(null);
  const [recordedWithMic, setRecordedWithMic] = useState<boolean>(false);
  const [recordedWithSystemAudio, setRecordedWithSystemAudio] = useState<boolean>(false);

  const outputFormat = useMemo(() => getPreferredOutputFormat(), []);
  const activePlate = useMemo(
    () => bgPlates.find((p) => p.id === activePlateId) ?? null,
    [bgPlates, activePlateId],
  );

  const liveStateRef = useRef({
    captureMode,
    quality,
    resolution,
    pipCorner,
    cameraEnabled,
    hasLiveCamera,
    screenShared,
    mirrorPreview,
    micMuted,
    noiseFilterEnabled,
    bgMode,
    blurStrength,
    naturalBlend,
    depthBlur,
    activePlate,
    selectedVideoId,
    selectedAudioId,
    isRecording,
    countdown,
    reviewTake,
    bgPlates,
  });

  useEffect(() => {
    liveStateRef.current = {
      captureMode,
      quality,
      resolution,
      pipCorner,
      cameraEnabled,
      hasLiveCamera,
      screenShared,
      mirrorPreview,
      micMuted,
      noiseFilterEnabled,
      bgMode,
      blurStrength,
      naturalBlend,
      depthBlur,
      activePlate,
      selectedVideoId,
      selectedAudioId,
      isRecording,
      countdown,
      reviewTake,
      bgPlates,
    };
  });

  const syncAudioStatus = useCallback(() => {
    const mixer = audioMixerRef.current;
    setAudioStatus({
      micActive: mixer?.hasMicAudio() ?? false,
      micMuted: liveStateRef.current.micMuted,
      systemAudioActive: mixer?.hasSystemAudio() ?? false,
    });
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) return;

      const videos: MediaDeviceSummary[] = [];
      const audios: MediaDeviceSummary[] = [];

      all.forEach((dev) => {
        if (dev.kind === 'videoinput') {
          videos.push({
            deviceId: dev.deviceId,
            label: dev.label || `Camera ${videos.length + 1}`,
            kind: 'videoinput',
          });
        } else if (dev.kind === 'audioinput') {
          audios.push({
            deviceId: dev.deviceId,
            label: dev.label || `Microphone ${audios.length + 1}`,
            kind: 'audioinput',
          });
        }
      });

      setVideoDevices(videos);
      setAudioDevices(audios);

      const currentVideoId =
        cameraStreamRef.current?.getVideoTracks()[0]?.getSettings().deviceId ?? '';
      if (currentVideoId) {
        setSelectedVideoId(currentVideoId);
      } else if (videos.length > 0 && !liveStateRef.current.selectedVideoId) {
        setSelectedVideoId(videos[0].deviceId);
      }

      const currentAudioId =
        micStreamRef.current?.getAudioTracks()[0]?.getSettings().deviceId ?? '';
      if (currentAudioId) {
        setSelectedAudioId(currentAudioId);
      } else if (audios.length > 0 && !liveStateRef.current.selectedAudioId) {
        setSelectedAudioId(audios[0].deviceId);
      }
    } catch {
      // Ignore device enumeration failure on restricted contexts
    }
  }, []);

  const clearCountdownTimers = useCallback(() => {
    countdownTimersRef.current.forEach((id) => window.clearTimeout(id));
    countdownTimersRef.current = [];
  }, []);

  const stopRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || !recorder.isRecording) return;
    liveStateRef.current.isRecording = false;
    try {
      const take = await recorder.stop();
      if (!mountedRef.current) {
        if (take.url.startsWith('blob:')) {
          URL.revokeObjectURL(take.url);
        }
        return;
      }
      setIsRecording(false);
      setIsPaused(false);
      setElapsedMs(0);
      setReviewTake((prev) => {
        if (prev?.url.startsWith('blob:')) {
          URL.revokeObjectURL(prev.url);
        }
        return take;
      });
    } catch {
      if (mountedRef.current) {
        setIsRecording(false);
        setIsPaused(false);
      }
    }
  }, []);

  const attachCameraTracks = useCallback(
    async (stream: MediaStream, isActive: () => boolean) => {
      const videoTracks = stream.getVideoTracks();
      const audioTracks = stream.getAudioTracks();

      if (!isActive()) {
        stopMediaStream(stream);
        return;
      }

      if (videoTracks.length > 0) {
        const nextCamStream = new MediaStream(videoTracks);
        stopMediaStream(cameraStreamRef.current);
        cameraStreamRef.current = nextCamStream;

        const videoEl = cameraVideoRef.current;
        if (videoEl) {
          videoEl.srcObject = nextCamStream;
          await videoEl.play().catch(() => {});
        }

        const primaryVideoTrack = videoTracks[0];
        primaryVideoTrack.addEventListener('ended', () => {
          if (cameraStreamRef.current !== nextCamStream || !mountedRef.current) {
            return;
          }
          cameraStreamRef.current = null;
          if (cameraVideoRef.current) {
            cameraVideoRef.current.srcObject = null;
          }
          liveStateRef.current.hasLiveCamera = false;
          setHasLiveCamera(false);
          setCameraPermission('no-device');
          compositorRef.current?.resetTemporalMask();
          segmenterRef.current?.reset();
          void refreshDevices();
        });

        segmenterRef.current?.reset();
        compositorRef.current?.resetTemporalMask();
        liveStateRef.current.hasLiveCamera = true;
        liveStateRef.current.cameraEnabled = true;
        setHasLiveCamera(true);
        setCameraEnabled(true);
      }

      if (audioTracks.length > 0) {
        const nextMicStream = new MediaStream(audioTracks);
        stopMediaStream(micStreamRef.current);
        micStreamRef.current = nextMicStream;
        audioMixerRef.current?.setMicStream(nextMicStream);
      }

      setCameraPermission('granted');
      setCameraError(null);
      syncAudioStatus();
      await refreshDevices();
    },
    [refreshDevices, syncAudioStatus],
  );

  const requestCameraAndMicInternal = useCallback(
    async (withAudio: boolean, isActive: () => boolean) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (isActive()) {
          setCameraPermission('no-device');
          liveStateRef.current.hasLiveCamera = false;
          setHasLiveCamera(false);
        }
        return;
      }

      if (isActive()) {
        setCameraPermission('checking');
        setCameraError(null);
      }

      const spec = getResolutionConfig(liveStateRef.current.resolution);
      const buildVideoConstraint = (deviceId?: string): MediaTrackConstraints => ({
        width: { ideal: spec.width },
        height: { ideal: spec.height },
        frameRate: { ideal: 30 },
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      });

      const buildAudioConstraint = (
        includeAudio: boolean,
        deviceId?: string,
      ): boolean | MediaTrackConstraints =>
        includeAudio
          ? {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            }
          : false;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: buildVideoConstraint(liveStateRef.current.selectedVideoId || undefined),
          audio: buildAudioConstraint(
            withAudio,
            liveStateRef.current.selectedAudioId || undefined,
          ),
        });
        await attachCameraTracks(stream, isActive);
        return;
      } catch (firstErr) {
        if (!isActive()) return;

        const errName = firstErr instanceof Error ? firstErr.name : '';

        // Retry cleanly without deviceId if a previously selected device was unplugged
        if (
          errName === 'OverconstrainedError' &&
          (liveStateRef.current.selectedVideoId || liveStateRef.current.selectedAudioId)
        ) {
          try {
            const fallbackStream = await navigator.mediaDevices.getUserMedia({
              video: buildVideoConstraint(),
              audio: buildAudioConstraint(withAudio),
            });
            await attachCameraTracks(fallbackStream, isActive);
            return;
          } catch (retryErr) {
            if (!isActive()) return;
            const classified = classifyMediaError(retryErr);
            setCameraPermission(classified.status);
            setCameraError(classified.message);
            liveStateRef.current.hasLiveCamera = false;
            setHasLiveCamera(false);
            return;
          }
        }

        // If mic is absent/blocked on desktop, retry camera-only when a video input exists
        if (
          withAudio &&
          (errName === 'NotFoundError' ||
            errName === 'DevicesNotFoundError' ||
            errName === 'NotAllowedError')
        ) {
          try {
            const devs = await navigator.mediaDevices.enumerateDevices?.();
            const hasVideoInput = devs?.some((d) => d.kind === 'videoinput') ?? false;
            const hasAudioInput = devs?.some((d) => d.kind === 'audioinput') ?? false;

            if (hasVideoInput && (!hasAudioInput || errName === 'NotFoundError')) {
              const videoOnlyStream = await navigator.mediaDevices.getUserMedia({
                video: buildVideoConstraint(),
                audio: false,
              });
              await attachCameraTracks(videoOnlyStream, isActive);
              return;
            }
          } catch {
            // Fall through to primary classification
          }
        }

        const classified = classifyMediaError(firstErr);
        setCameraPermission(classified.status);
        setCameraError(classified.message);
        liveStateRef.current.hasLiveCamera = false;
        setHasLiveCamera(false);
        void refreshDevices();
      }
    },
    [attachCameraTracks, refreshDevices],
  );

  // Initialize WebGLCompositor, SegmentationEngine, AudioMixer, RecorderController & permissions on mount
  useEffect(() => {
    let active = true;
    mountedRef.current = true;

    const spec = getResolutionConfig(liveStateRef.current.resolution);
    const compositor = new WebGLCompositor(spec.width, spec.height);
    const segmenter = new SegmentationEngine();
    const audioMixer = new AudioMixer();
    const recorder = new RecorderController();

    compositorRef.current = compositor;
    segmenterRef.current = segmenter;
    audioMixerRef.current = audioMixer;
    recorderRef.current = recorder;

    audioMixer.setMicMuted(liveStateRef.current.micMuted);
    audioMixer.setNoiseFilterEnabled(liveStateRef.current.noiseFilterEnabled);

    void segmenter.init();

    const initPermissions = async () => {
      try {
        await navigator.permissions?.query({ name: 'camera' as PermissionName });
      } catch {
        // Ignore if Permissions API or 'camera' descriptor is unsupported
      }
      if (!active) return;
      await requestCameraAndMicInternal(true, () => active);
    };

    void initPermissions();

    const handleDeviceChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    const camVideoEl = cameraVideoRef.current;
    const scrVideoEl = screenVideoRef.current;

    return () => {
      active = false;
      mountedRef.current = false;
      navigator.mediaDevices?.removeEventListener?.(
        'devicechange',
        handleDeviceChange,
      );
      clearCountdownTimers();
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;

      stopMediaStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
      stopMediaStream(micStreamRef.current);
      micStreamRef.current = null;
      stopMediaStream(screenStreamRef.current);
      screenStreamRef.current = null;

      if (camVideoEl) camVideoEl.srcObject = null;
      if (scrVideoEl) scrVideoEl.srcObject = null;

      if (liveStateRef.current.reviewTake?.url.startsWith('blob:')) {
        URL.revokeObjectURL(liveStateRef.current.reviewTake.url);
      }
      liveStateRef.current.bgPlates.forEach((plate) => revokeBackgroundPlate(plate));

      recorder.dispose();
      audioMixer.dispose();
      segmenter.dispose();
      compositor.dispose();

      recorderRef.current = null;
      audioMixerRef.current = null;
      segmenterRef.current = null;
      compositorRef.current = null;
    };
  }, [clearCountdownTimers, refreshDevices, requestCameraAndMicInternal]);

  // Resize WebGLCompositor cleanly when resolution preset changes
  useEffect(() => {
    const spec = getResolutionConfig(resolution);
    compositorRef.current?.resize(spec.width, spec.height);

    const videoTrack = cameraStreamRef.current?.getVideoTracks()[0];
    if (videoTrack && !liveStateRef.current.isRecording) {
      videoTrack
        .applyConstraints({
          width: { ideal: spec.width },
          height: { ideal: spec.height },
          frameRate: { ideal: 30 },
        })
        .catch(() => {});
    }
  }, [resolution]);

  // Single shared frame render callback for visible rAF AND background tab Web Worker
  const renderFrame = useCallback(() => {
    const canvas = previewCanvasRef.current;
    const compositor = compositorRef.current;
    if (!canvas || !compositor) return;

    const state = liveStateRef.current;
    const mode = state.captureMode;
    const currentBgMode = state.bgMode;
    const plate = state.activePlate;
    const camVideo = cameraVideoRef.current;
    const scrVideo = screenVideoRef.current;

    const camReady =
      state.cameraEnabled &&
      state.hasLiveCamera &&
      isVideoReady(camVideo);
    const scrReady = state.screenShared && isVideoReady(scrVideo);
    const now = performance.now();

    if (mode === 'camera') {
      const effectiveBgMode: BackgroundMode =
        (currentBgMode === 'ai' || currentBgMode === 'image') && !plate
          ? 'off'
          : currentBgMode;

      let maskResult = null;
      if (camReady && camVideo && effectiveBgMode !== 'off') {
        maskResult = segmenterRef.current?.segment(camVideo, now) ?? null;
      }

      compositor.renderCameraFrame(
        {
          fgSource: camReady ? camVideo : null,
          bgMode: effectiveBgMode,
          bgMedia: plate?.image ?? null,
          maskData: maskResult?.data ?? null,
          maskWidth: maskResult?.width,
          maskHeight: maskResult?.height,
          naturalBlend: state.naturalBlend,
          depthBlur:
            effectiveBgMode === 'blur'
              ? state.blurStrength
              : state.depthBlur,
          mirror: false,
          timeSec: now * 0.001,
        },
        canvas,
      );
      return;
    }

    if (mode === 'screen') {
      compositor.renderScreenFrame(
        {
          screenSource: scrReady ? scrVideo : null,
          backdropColor: '#09090B',
        },
        canvas,
      );
      return;
    }

    // Screen + Cam mode
    const effectiveBgMode: BackgroundMode =
      (currentBgMode === 'ai' || currentBgMode === 'image') && !plate
        ? 'off'
        : currentBgMode;

    let maskResult = null;
    if (camReady && camVideo) {
      maskResult = segmenterRef.current?.segment(camVideo, now) ?? null;
    }

    const mirrorPip =
      state.mirrorPreview &&
      !state.isRecording &&
      state.countdown === null;

    compositor.renderScreenCamFrame(
      {
        screenSource: scrReady ? scrVideo : null,
        fgSource: camReady ? camVideo : null,
        bgMode: effectiveBgMode,
        bgMedia: plate?.image ?? null,
        maskData: maskResult?.data ?? null,
        maskWidth: maskResult?.width,
        maskHeight: maskResult?.height,
        naturalBlend: state.naturalBlend,
        depthBlur:
          effectiveBgMode === 'blur'
            ? state.blurStrength
            : state.depthBlur,
        pipCorner: state.pipCorner,
        mirrorMask: mirrorPip,
        backdropColor: '#09090B',
        timeSec: now * 0.001,
      },
      canvas,
    );
  }, []);

  // Visible rAF render loop + throttled VU meter / recording timer updates
  useEffect(() => {
    if (reviewTake) return;

    let rafId = 0;
    const FRAME_INTERVAL_MS = 32;
    let lastRenderMs = -FRAME_INTERVAL_MS;
    let lastUiUpdate = 0;

    const tick = (now: number) => {
      if (document.visibilityState === 'visible' && now - lastRenderMs >= FRAME_INTERVAL_MS) {
        lastRenderMs = now;
        renderFrame();
      }

      if (now - lastUiUpdate >= 80) {
        lastUiUpdate = now;
        if (audioMixerRef.current) {
          setMicLevel(audioMixerRef.current.getMicLevel());
        }
        if (recorderRef.current?.isRecording) {
          setElapsedMs(recorderRef.current.getElapsedMs());
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [renderFrame, reviewTake]);

  const requestScreenShare = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScreenError('Screen sharing is not supported in this browser.');
      return;
    }

    setScreenError(null);
    const displayOptions = {
      video: {
        frameRate: { ideal: 30, max: 60 },
      },
      audio: {
        suppressLocalAudioPlayback: false,
      },
      systemAudio: 'include',
      surfaceSwitching: 'include',
      selfBrowserSurface: 'exclude',
    } as unknown as DisplayMediaStreamOptions;

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
      if (!mountedRef.current) {
        stopMediaStream(stream);
        return;
      }

      const previousScreen = screenStreamRef.current;
      screenStreamRef.current = stream;
      stopMediaStream(previousScreen);

      const scrVideo = screenVideoRef.current;
      if (scrVideo) {
        scrVideo.srcObject = stream;
        await scrVideo.play().catch(() => {});
      }

      audioMixerRef.current?.setSystemStream(stream);
      liveStateRef.current.screenShared = true;
      setScreenShared(true);
      syncAudioStatus();

      const primaryTrack = stream.getVideoTracks()[0];
      primaryTrack?.addEventListener('ended', () => {
        if (screenStreamRef.current !== stream || !mountedRef.current) return;
        screenStreamRef.current = null;
        if (screenVideoRef.current) {
          screenVideoRef.current.srcObject = null;
        }
        audioMixerRef.current?.setSystemStream(null);
        liveStateRef.current.screenShared = false;
        setScreenShared(false);
        syncAudioStatus();

        if (
          recorderRef.current?.isRecording &&
          liveStateRef.current.captureMode === 'screen'
        ) {
          void stopRecording();
        }
      });
    } catch (err) {
      if (!mountedRef.current) return;
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'AbortError') {
        return;
      }
      setScreenError(
        err instanceof Error
          ? err.message
          : 'Unable to start screen sharing.',
      );
    }
  }, [stopRecording, syncAudioStatus]);

  const handleModeChange = useCallback(
    (nextMode: CaptureMode) => {
      const state = liveStateRef.current;
      if (state.isRecording || state.countdown !== null || state.reviewTake) {
        return;
      }
      liveStateRef.current.captureMode = nextMode;
      setCaptureMode(nextMode);
      setOpenMenu('none');
      setScreenError(null);
      compositorRef.current?.resetTemporalMask();
      segmenterRef.current?.reset();

      if (
        (nextMode === 'screen' || nextMode === 'screen-cam') &&
        !screenStreamRef.current
      ) {
        void requestScreenShare();
      }
    },
    [requestScreenShare],
  );

  const handleToggleMicMute = useCallback(() => {
    const mixer = audioMixerRef.current;
    if (!mixer?.hasMicAudio()) {
      void (async () => {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              ...(liveStateRef.current.selectedAudioId
                ? { deviceId: { exact: liveStateRef.current.selectedAudioId } }
                : {}),
            },
          });
          if (!mountedRef.current) {
            stopMediaStream(micStream);
            return;
          }
          stopMediaStream(micStreamRef.current);
          micStreamRef.current = micStream;
          mixer?.setMicStream(micStream);
          mixer?.setMicMuted(false);
          liveStateRef.current.micMuted = false;
          setMicMuted(false);
          syncAudioStatus();
          void refreshDevices();
        } catch {
          // Ignore if mic permission denied or absent
        }
      })();
      return;
    }

    const nextMuted = !liveStateRef.current.micMuted;
    liveStateRef.current.micMuted = nextMuted;
    setMicMuted(nextMuted);
    mixer.setMicMuted(nextMuted);
    setAudioStatus((prev) => ({ ...prev, micMuted: nextMuted }));
  }, [refreshDevices, syncAudioStatus]);

  const handleSelectAudioDevice = useCallback(
    (deviceId: string) => {
      setSelectedAudioId(deviceId);
      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: { exact: deviceId },
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          if (!mountedRef.current) {
            stopMediaStream(stream);
            return;
          }
          stopMediaStream(micStreamRef.current);
          micStreamRef.current = stream;
          audioMixerRef.current?.setMicStream(stream);
          syncAudioStatus();
        } catch {
          // Keep current mic if device switch fails
        }
      })();
    },
    [syncAudioStatus],
  );

  const handleToggleNoiseFilter = useCallback(() => {
    const next = !liveStateRef.current.noiseFilterEnabled;
    liveStateRef.current.noiseFilterEnabled = next;
    setNoiseFilterEnabled(next);
    audioMixerRef.current?.setNoiseFilterEnabled(next);
  }, []);

  const handleToggleCamera = useCallback(() => {
    const state = liveStateRef.current;
    const currentlyOn = state.cameraEnabled && state.hasLiveCamera;

    if (currentlyOn) {
      if (state.isRecording || state.countdown !== null) {
        cameraStreamRef.current?.getVideoTracks().forEach((t) => {
          t.enabled = false;
        });
        liveStateRef.current.cameraEnabled = false;
        setCameraEnabled(false);
        return;
      }

      stopMediaStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
      if (cameraVideoRef.current) {
        cameraVideoRef.current.srcObject = null;
      }
      liveStateRef.current.cameraEnabled = false;
      liveStateRef.current.hasLiveCamera = false;
      setCameraEnabled(false);
      setHasLiveCamera(false);
      compositorRef.current?.resetTemporalMask();
      return;
    }

    liveStateRef.current.cameraEnabled = true;
    setCameraEnabled(true);
    const existingTrack = cameraStreamRef.current?.getVideoTracks()[0];
    if (existingTrack && existingTrack.readyState === 'live') {
      existingTrack.enabled = true;
      liveStateRef.current.hasLiveCamera = true;
      setHasLiveCamera(true);
      return;
    }

    const needAudio = !(audioMixerRef.current?.hasMicAudio() ?? false);
    void requestCameraAndMicInternal(needAudio, () => mountedRef.current);
  }, [requestCameraAndMicInternal]);

  const handleSelectVideoDevice = useCallback(
    (deviceId: string) => {
      setSelectedVideoId(deviceId);
      void (async () => {
        const spec = getResolutionConfig(liveStateRef.current.resolution);
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: { exact: deviceId },
              width: { ideal: spec.width },
              height: { ideal: spec.height },
              frameRate: { ideal: 30 },
            },
            audio: false,
          });
          await attachCameraTracks(stream, () => mountedRef.current);
        } catch {
          // Keep active camera if switch fails
        }
      })();
    },
    [attachCameraTracks],
  );

  const handleCyclePipCorner = useCallback(() => {
    setPipCorner((prev) => {
      const idx = PIP_CORNERS.indexOf(prev);
      return PIP_CORNERS[(idx + 1) % PIP_CORNERS.length];
    });
  }, []);

  const handleChangeBgMode = useCallback((nextMode: BackgroundMode) => {
    setBgMode(nextMode);
    setAiError(null);
    compositorRef.current?.resetTemporalMask();

    const state = liveStateRef.current;
    if (
      (nextMode === 'ai' || nextMode === 'image') &&
      !state.activePlate &&
      state.bgPlates.length > 0
    ) {
      const preferred =
        state.bgPlates.find((p) => p.source === (nextMode === 'ai' ? 'ai' : 'upload')) ??
        state.bgPlates[0];
      if (preferred) {
        setActivePlateId(preferred.id);
      }
    }
  }, []);

  const handleSaveApiKey = useCallback((key: string) => {
    const trimmed = key.trim();
    saveGeminiApiKey(trimmed);
    setApiKey(trimmed);
    setAiError(null);
  }, []);

  const handleClearApiKey = useCallback(() => {
    clearGeminiApiKey();
    setApiKey('');
  }, []);

  const handleCancelAi = useCallback(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setIsGeneratingAi(false);
  }, []);

  const handleGenerateAi = useCallback(
    (overrideKey?: string) => {
      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setIsGeneratingAi(true);
      setAiError(null);

      const state = liveStateRef.current;
      const camVideo =
        state.cameraEnabled &&
        state.hasLiveCamera &&
        isVideoReady(cameraVideoRef.current)
          ? cameraVideoRef.current
          : null;

      void generateSceneMatchedBackground({
        apiKey: overrideKey ?? apiKey,
        prompt: aiPrompt,
        model: aiModel,
        video: camVideo,
        signal: controller.signal,
      })
        .then((plate) => {
          if (controller.signal.aborted || !mountedRef.current) {
            revokeBackgroundPlate(plate);
            return;
          }
          setBgPlates((prev) => [plate, ...prev]);
          setActivePlateId(plate.id);
          setBgMode('ai');
          compositorRef.current?.resetTemporalMask();
        })
        .catch((err) => {
          if (
            controller.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError') ||
            !mountedRef.current
          ) {
            return;
          }
          setAiError(
            err instanceof Error
              ? err.message
              : 'Failed to generate AI studio background.',
          );
        })
        .finally(() => {
          if (aiAbortRef.current === controller) {
            aiAbortRef.current = null;
            if (mountedRef.current) {
              setIsGeneratingAi(false);
            }
          }
        });
    },
    [aiModel, aiPrompt, apiKey],
  );

  const handleUploadImage = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      setAiError('Select an image file (PNG, JPG, or WebP).');
      return;
    }

    setAiError(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (!mountedRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      const plate: BackgroundPlate = {
        id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        url,
        prompt: file.name,
        source: 'upload',
        createdAt: Date.now(),
        image: img,
      };
      setBgPlates((prev) => [plate, ...prev]);
      setActivePlateId(plate.id);
      setBgMode('image');
      compositorRef.current?.resetTemporalMask();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      if (mountedRef.current) {
        setAiError('Failed to decode the selected image.');
      }
    };
    img.src = url;
  }, []);

  const handleSelectPlate = useCallback((plate: BackgroundPlate) => {
    setActivePlateId(plate.id);
    compositorRef.current?.resetTemporalMask();
  }, []);

  const startActualRecording = useCallback(() => {
    const canvas = previewCanvasRef.current;
    const recorder = recorderRef.current;
    const mixer = audioMixerRef.current;
    if (!canvas || !recorder || !mixer) return;

    liveStateRef.current.isRecording = true;
    setRecordedWithMic(mixer.hasMicAudio() && !liveStateRef.current.micMuted);
    setRecordedWithSystemAudio(mixer.hasSystemAudio());

    renderFrame();
    recorder.start({
      canvas,
      audioStream: mixer.getMixedStream(),
      resolution: liveStateRef.current.resolution,
      quality: liveStateRef.current.quality,
      fps: 30,
      onBackgroundTick: renderFrame,
    });

    setIsRecording(true);
    setIsPaused(false);
    setElapsedMs(0);
  }, [renderFrame]);

  const cancelCountdown = useCallback(() => {
    clearCountdownTimers();
    liveStateRef.current.countdown = null;
    setCountdown(null);
  }, [clearCountdownTimers]);

  const canRecord =
    captureMode === 'camera'
      ? cameraEnabled && hasLiveCamera
      : screenShared;

  const handleRecordClick = useCallback(() => {
    if (liveStateRef.current.isRecording) {
      void stopRecording();
      return;
    }

    if (liveStateRef.current.countdown !== null) {
      cancelCountdown();
      return;
    }

    if (!canRecord) return;

    setOpenMenu('none');
    void audioMixerRef.current?.ensureReady();

    clearCountdownTimers();
    liveStateRef.current.countdown = 3;
    setCountdown(3);

    const t1 = window.setTimeout(() => {
      if (mountedRef.current) {
        liveStateRef.current.countdown = 2;
        setCountdown(2);
      }
    }, 1000);
    const t2 = window.setTimeout(() => {
      if (mountedRef.current) {
        liveStateRef.current.countdown = 1;
        setCountdown(1);
      }
    }, 2000);
    const t3 = window.setTimeout(() => {
      if (!mountedRef.current) return;
      liveStateRef.current.countdown = null;
      setCountdown(null);
      startActualRecording();
    }, 3000);

    countdownTimersRef.current = [t1, t2, t3];
  }, [canRecord, cancelCountdown, clearCountdownTimers, startActualRecording, stopRecording]);

  const handleTogglePause = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || !recorder.isRecording) return;
    if (recorder.isPaused) {
      recorder.resume();
      setIsPaused(false);
    } else {
      recorder.pause();
      setIsPaused(true);
    }
  }, []);

  const handleDownloadTake = useCallback((take: RecordedTake) => {
    recorderRef.current?.downloadTake(take);
  }, []);

  const handleNewRecording = useCallback(() => {
    setReviewTake((prev) => {
      if (prev?.url.startsWith('blob:')) {
        URL.revokeObjectURL(prev.url);
      }
      return null;
    });
  }, []);

  // Cancel countdown on Escape key
  useEffect(() => {
    if (countdown === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelCountdown();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [cancelCountdown, countdown]);

  return (
    <div className="studio-shell">
      <video ref={cameraVideoRef} className="sr-video" playsInline muted autoPlay />
      <video ref={screenVideoRef} className="sr-video" playsInline muted autoPlay />

      <TopBar
        captureMode={captureMode}
        onChangeMode={handleModeChange}
        quality={quality}
        onChangeQuality={setQuality}
        resolution={resolution}
        onChangeResolution={setResolution}
        outputFormat={outputFormat}
        isRecording={isRecording}
        isPaused={isPaused}
        isCountingDown={countdown !== null}
        isReviewing={reviewTake !== null}
        elapsedMs={elapsedMs}
      />

      <main className="studio-main">
        <StageCanvas
          previewCanvasRef={previewCanvasRef}
          captureMode={captureMode}
          pipCorner={pipCorner}
          mirrorPreview={mirrorPreview}
          cameraPermission={cameraPermission}
          cameraEnabled={cameraEnabled}
          hasLiveCamera={hasLiveCamera}
          cameraError={cameraError}
          screenShared={screenShared}
          screenError={screenError}
          countdown={countdown}
          reviewTake={reviewTake}
          recordedWithMic={recordedWithMic}
          recordedWithSystemAudio={recordedWithSystemAudio}
          onCyclePipCorner={handleCyclePipCorner}
          onAllowCameraAndMic={() =>
            void requestCameraAndMicInternal(true, () => mountedRef.current)
          }
          onAllowCameraOnly={() =>
            void requestCameraAndMicInternal(false, () => mountedRef.current)
          }
          onEnableCamera={handleToggleCamera}
          onSwitchToScreen={() => handleModeChange('screen')}
          onRequestScreen={() => void requestScreenShare()}
          onDownloadTake={handleDownloadTake}
          onNewRecording={handleNewRecording}
        />

        {!reviewTake && (
          <FloatingDock
            captureMode={captureMode}
            bgMode={bgMode}
            pipCorner={pipCorner}
            screenShared={screenShared}
            cameraEnabled={cameraEnabled}
            hasLiveCamera={hasLiveCamera}
            canRecord={canRecord}
            isRecording={isRecording}
            isPaused={isPaused}
            isCountingDown={countdown !== null}
            micLevel={micLevel}
            audioStatus={audioStatus}
            noiseFilterEnabled={noiseFilterEnabled}
            mirrorPreview={mirrorPreview}
            audioDevices={audioDevices}
            videoDevices={videoDevices}
            selectedAudioId={selectedAudioId}
            selectedVideoId={selectedVideoId}
            openMenu={openMenu}
            bgTriggerRef={bgTriggerRef}
            onSetOpenMenu={setOpenMenu}
            onToggleMicMute={handleToggleMicMute}
            onSelectAudioDevice={handleSelectAudioDevice}
            onToggleNoiseFilter={handleToggleNoiseFilter}
            onToggleCamera={handleToggleCamera}
            onSelectVideoDevice={handleSelectVideoDevice}
            onToggleMirrorPreview={() => setMirrorPreview((prev) => !prev)}
            onSwitchScreen={() => void requestScreenShare()}
            onCyclePipCorner={handleCyclePipCorner}
            onRecordClick={handleRecordClick}
            onTogglePause={handleTogglePause}
            backgroundPopover={
              <BackgroundPopover
                isOpen={openMenu === 'background'}
                triggerRef={bgTriggerRef}
                bgMode={bgMode}
                onChangeBgMode={handleChangeBgMode}
                blurStrength={blurStrength}
                onChangeBlurStrength={setBlurStrength}
                naturalBlend={naturalBlend}
                onChangeNaturalBlend={setNaturalBlend}
                depthBlur={depthBlur}
                onChangeDepthBlur={setDepthBlur}
                aiPrompt={aiPrompt}
                onChangeAiPrompt={setAiPrompt}
                aiModel={aiModel}
                onChangeAiModel={setAiModel}
                apiKey={apiKey}
                onSaveApiKey={handleSaveApiKey}
                onClearApiKey={handleClearApiKey}
                isGenerating={isGeneratingAi}
                aiError={aiError}
                hasLiveCamera={cameraEnabled && hasLiveCamera}
                bgPlates={bgPlates}
                activePlateId={activePlateId}
                onSelectPlate={handleSelectPlate}
                onGenerateAi={handleGenerateAi}
                onCancelAi={handleCancelAi}
                onUploadImage={handleUploadImage}
                onClose={() => setOpenMenu('none')}
              />
            }
          />
        )}
      </main>
    </div>
  );
}
