import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_QUALITY_PRESET,
  getEncodingProfile,
  RESOLUTION_PRESETS,
} from '../types/studio';
import {
  createMediaRecorderWithFallback,
  formatTakeFilename,
  getMimeExtension,
  getPreferredOutputFormat,
  getSupportedMimeTypes,
  RECORDER_MIME_PRIORITY,
  RecorderController,
} from './RecorderController';

interface TestMediaRecorderOptions extends MediaRecorderOptions {
  audioBitrateMode?: 'constant' | 'variable';
}

describe('RecorderController helpers', () => {
  it('maintains the exact Level 4.0 MP4 -> WebM codec priority chain without Level 3.0', () => {
    expect(RECORDER_MIME_PRIORITY).toEqual([
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
      'video/mp4;codecs=avc1.42E028,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus',
      'video/mp4;codecs=avc1.4D4028,opus',
      'video/mp4;codecs=avc1.42E028,opus',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]);

    expect(RECORDER_MIME_PRIORITY.some((m) => m.includes('avc1.42E01E'))).toBe(false);
    expect(RECORDER_MIME_PRIORITY.some((m) => m.includes('avc1.640028'))).toBe(true);
    expect(RECORDER_MIME_PRIORITY.some((m) => m.includes('avc1.4D4028'))).toBe(true);
    expect(RECORDER_MIME_PRIORITY.some((m) => m.includes('avc1.42E028'))).toBe(true);
  });

  it('returns exact encoding profiles for compact, balanced, and studio at 1080p and 720p', () => {
    expect(DEFAULT_QUALITY_PRESET).toBe('balanced');

    expect(getEncodingProfile('1080p')).toEqual({
      width: 1920,
      height: 1080,
      videoBitrate: 4_000_000,
      audioBitrate: 128_000,
    });
    expect(getEncodingProfile('1080p', 'compact')).toEqual({
      width: 1920,
      height: 1080,
      videoBitrate: 2_500_000,
      audioBitrate: 96_000,
    });
    expect(getEncodingProfile('1080p', 'balanced')).toEqual({
      width: 1920,
      height: 1080,
      videoBitrate: 4_000_000,
      audioBitrate: 128_000,
    });
    expect(getEncodingProfile('1080p', 'studio')).toEqual({
      width: 1920,
      height: 1080,
      videoBitrate: 7_500_000,
      audioBitrate: 160_000,
    });

    expect(getEncodingProfile('720p')).toEqual({
      width: 1280,
      height: 720,
      videoBitrate: 2_500_000,
      audioBitrate: 128_000,
    });
    expect(getEncodingProfile('720p', 'compact')).toEqual({
      width: 1280,
      height: 720,
      videoBitrate: 1_500_000,
      audioBitrate: 96_000,
    });
    expect(getEncodingProfile('720p', 'balanced')).toEqual({
      width: 1280,
      height: 720,
      videoBitrate: 2_500_000,
      audioBitrate: 128_000,
    });
    expect(getEncodingProfile('720p', 'studio')).toEqual({
      width: 1280,
      height: 720,
      videoBitrate: 4_500_000,
      audioBitrate: 160_000,
    });

    expect(RESOLUTION_PRESETS['1080p'].bitrate).toBe(4_000_000);
    expect(RESOLUTION_PRESETS['720p'].bitrate).toBe(2_500_000);
  });

  it('filters supported MIME types in priority order and derives MP4/WebM format', () => {
    const chromeSupported = new Set([
      'video/webm;codecs=vp9,opus',
      'video/mp4;codecs=avc1.640028,opus',
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
    ]);
    const list = getSupportedMimeTypes((m) => chromeSupported.has(m));
    expect(list).toEqual([
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus',
      'video/webm;codecs=vp9,opus',
    ]);
    expect(getPreferredOutputFormat((m) => chromeSupported.has(m))).toBe('MP4');

    const firefoxSupported = new Set([
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ]);
    expect(getSupportedMimeTypes((m) => firefoxSupported.has(m))).toEqual([
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]);
    expect(getPreferredOutputFormat((m) => firefoxSupported.has(m))).toBe('WebM');
  });

  it('derives file extensions accurately from MIME strings', () => {
    expect(getMimeExtension('video/mp4;codecs=avc1.640028,mp4a.40.2')).toBe('mp4');
    expect(getMimeExtension('video/mp4')).toBe('mp4');
    expect(getMimeExtension('video/webm;codecs=vp9,opus')).toBe('webm');
    expect(getMimeExtension('video/webm')).toBe('webm');
  });

  it('passes audioBitrateMode variable and defaults audioBitsPerSecond to 128_000', () => {
    let capturedOptions: TestMediaRecorderOptions | undefined;

    class CapturingMediaRecorder {
      public readonly mimeType: string;

      public static isTypeSupported(mime: string): boolean {
        return mime === 'video/mp4;codecs=avc1.640028,mp4a.40.2';
      }

      constructor(_stream: MediaStream, options?: TestMediaRecorderOptions) {
        capturedOptions = options;
        this.mimeType = options?.mimeType ?? 'video/mp4';
      }
    }

    const created = createMediaRecorderWithFallback({} as MediaStream, 4_000_000, undefined, {
      MediaRecorderClass: CapturingMediaRecorder as unknown as typeof MediaRecorder,
    });

    expect(created.mimeType).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(capturedOptions).toEqual({
      mimeType: 'video/mp4;codecs=avc1.640028,mp4a.40.2',
      videoBitsPerSecond: 4_000_000,
      audioBitsPerSecond: 128_000,
      audioBitrateMode: 'variable',
    });
  });

  it('falls back gracefully when constructor throws despite isTypeSupported returning true', () => {
    const attempted: string[] = [];

    class FlakyMediaRecorder {
      public readonly mimeType: string;

      public static isTypeSupported(mime: string): boolean {
        return (
          mime === 'video/mp4;codecs=avc1.640028,mp4a.40.2' ||
          mime === 'video/mp4;codecs=avc1.640028,opus' ||
          mime === 'video/webm;codecs=vp9,opus'
        );
      }

      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        const requested = options?.mimeType ?? 'video/webm';
        attempted.push(requested);
        if (requested === 'video/mp4;codecs=avc1.640028,mp4a.40.2') {
          throw new Error('NotSupportedError: AAC encoder unavailable');
        }
        this.mimeType = requested;
      }
    }

    const fakeStream = {} as MediaStream;
    const created = createMediaRecorderWithFallback(fakeStream, 4_000_000, 128_000, {
      MediaRecorderClass: FlakyMediaRecorder as unknown as typeof MediaRecorder,
    });

    expect(attempted).toEqual([
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus',
    ]);
    expect(created.mimeType).toBe('video/mp4;codecs=avc1.640028,opus');
    expect(created.extension).toBe('mp4');
  });

  it('falls back all the way to WebM when all MP4 constructors fail', () => {
    class WebmOnlyAfterThrowRecorder {
      public readonly mimeType: string;

      public static isTypeSupported(mime: string): boolean {
        return (
          mime === 'video/mp4;codecs=avc1.42E028,mp4a.40.2' ||
          mime === 'video/webm;codecs=vp9,opus'
        );
      }

      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        const requested = options?.mimeType ?? '';
        if (requested.includes('mp4')) {
          throw new Error('MP4 muxer disabled');
        }
        this.mimeType = requested || 'video/webm';
      }
    }

    const created = createMediaRecorderWithFallback({} as MediaStream, 2_500_000, 128_000, {
      MediaRecorderClass: WebmOnlyAfterThrowRecorder as unknown as typeof MediaRecorder,
    });

    expect(created.mimeType).toBe('video/webm;codecs=vp9,opus');
    expect(created.extension).toBe('webm');
  });

  it('invokes recorder.start() with undefined (no 1000ms timeslice) and uses selected quality profile', () => {
    const startSpy = vi.fn();
    let capturedOptions: TestMediaRecorderOptions | undefined;

    class FakeMediaStream {
      public tracks: MediaStreamTrack[];

      constructor(tracks: MediaStreamTrack[] = []) {
        this.tracks = tracks;
      }

      public getVideoTracks(): MediaStreamTrack[] {
        return this.tracks;
      }

      public getTracks(): MediaStreamTrack[] {
        return this.tracks;
      }
    }

    class FakeMediaRecorder {
      public readonly mimeType: string;
      public state = 'inactive';
      public ondataavailable: ((ev: BlobEvent) => void) | null = null;
      public onstop: (() => void) | null = null;
      public onerror: (() => void) | null = null;

      public static isTypeSupported(mime: string): boolean {
        return mime === 'video/mp4;codecs=avc1.640028,mp4a.40.2';
      }

      constructor(_stream: MediaStream, options?: TestMediaRecorderOptions) {
        capturedOptions = options;
        this.mimeType = options?.mimeType ?? 'video/mp4';
      }

      public start(timeslice?: number): void {
        this.state = 'recording';
        startSpy(timeslice);
      }

      public stop(): void {
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    vi.stubGlobal('MediaStream', FakeMediaStream);
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    const controller = new RecorderController();
    try {
      const dummyTrack = { stop: vi.fn() } as unknown as MediaStreamTrack;
      const fakeCaptureStream = new FakeMediaStream([dummyTrack]) as unknown as MediaStream;
      const fakeCanvas = {
        width: 1920,
        height: 1080,
        captureStream: vi.fn(() => fakeCaptureStream),
      } as unknown as HTMLCanvasElement;

      controller.start({
        canvas: fakeCanvas,
        resolution: '1080p',
        quality: 'compact',
      });

      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(startSpy).toHaveBeenCalledWith(undefined);
      expect(capturedOptions).toEqual({
        mimeType: 'video/mp4;codecs=avc1.640028,mp4a.40.2',
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 96_000,
        audioBitrateMode: 'variable',
      });
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('formats download filenames as framecut-YYYYMMDD-HHmm.<ext>', () => {
    const sampleDate = new Date(2026, 11, 5, 9, 7); // Dec 5, 2026 09:07 local
    expect(formatTakeFilename('mp4', sampleDate)).toBe('framecut-20261205-0907.mp4');
    expect(formatTakeFilename('webm', sampleDate)).toBe('framecut-20261205-0907.webm');
  });
});
