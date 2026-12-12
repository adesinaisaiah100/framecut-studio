import { describe, expect, it } from 'vitest';
import {
  createMediaRecorderWithFallback,
  formatTakeFilename,
  getMimeExtension,
  getPreferredOutputFormat,
  getSupportedMimeTypes,
  RECORDER_MIME_PRIORITY,
} from './RecorderController';

describe('RecorderController helpers', () => {
  it('maintains the exact MP4 -> WebM codec priority chain', () => {
    expect(RECORDER_MIME_PRIORITY).toEqual([
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,opus',
      'video/mp4;codecs=avc1.42E01E,opus',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]);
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
    const created = createMediaRecorderWithFallback(fakeStream, 14_000_000, 192_000, {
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
          mime === 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' ||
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

    const created = createMediaRecorderWithFallback({} as MediaStream, 8_000_000, 192_000, {
      MediaRecorderClass: WebmOnlyAfterThrowRecorder as unknown as typeof MediaRecorder,
    });

    expect(created.mimeType).toBe('video/webm;codecs=vp9,opus');
    expect(created.extension).toBe('webm');
  });

  it('formats download filenames as framecut-YYYYMMDD-HHmm.<ext>', () => {
    const sampleDate = new Date(2026, 11, 5, 9, 7); // Dec 5, 2026 09:07 local
    expect(formatTakeFilename('mp4', sampleDate)).toBe('framecut-20261205-0907.mp4');
    expect(formatTakeFilename('webm', sampleDate)).toBe('framecut-20261205-0907.webm');
  });
});
