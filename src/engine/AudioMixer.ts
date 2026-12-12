/**
 * Broadcast-grade Web Audio API studio mixer.
 * Chains Mic (+ optional System Audio) -> 80Hz High-Pass Filter -> Gain ->
 * DynamicsCompressor -> AnalyserNode (live VU metering) -> MediaStreamDestination
 * so recordings have polished, consistent voice levels.
 */
export class AudioMixer {
  private ctx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private sysSource: MediaStreamAudioSourceNode | null = null;
  private highPass: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private timeData = new Uint8Array(256);

  private voicePolish = true;
  private muted = false;
  private gain = 1.0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.highPass = this.ctx.createBiquadFilter();
      this.highPass.type = 'highpass';
      this.highPass.frequency.value = 80;

      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.gain;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -20;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.14;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.78;
      this.timeData = new Uint8Array(this.analyser.fftSize);

      this.destination = this.ctx.createMediaStreamDestination();
      this.rewireChain();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private rewireChain(): void {
    if (!this.highPass || !this.gainNode || !this.compressor || !this.analyser || !this.destination) return;
    try {
      this.highPass.disconnect();
      this.gainNode.disconnect();
      this.compressor.disconnect();
      this.analyser.disconnect();
    } catch {
      // Ignore disconnect errors on unlinked nodes
    }

    if (this.voicePolish) {
      this.highPass.connect(this.gainNode);
      this.gainNode.connect(this.compressor);
      this.compressor.connect(this.analyser);
    } else {
      this.highPass.connect(this.gainNode);
      this.gainNode.connect(this.analyser);
    }
    this.analyser.connect(this.destination);
  }

  public setMicStream(stream: MediaStream | null): void {
    this.micSource?.disconnect();
    this.micSource = null;
    if (!stream || stream.getAudioTracks().length === 0) return;

    const ctx = this.ensureContext();
    this.micSource = ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.highPass!);
  }

  public setSystemStream(stream: MediaStream | null): void {
    this.sysSource?.disconnect();
    this.sysSource = null;
    if (!stream || stream.getAudioTracks().length === 0) return;

    const ctx = this.ensureContext();
    this.sysSource = ctx.createMediaStreamSource(stream);
    this.sysSource.connect(this.analyser!);
  }

  public updateSettings(opts: { muted: boolean; gain: number; voicePolish: boolean }): void {
    this.muted = opts.muted;
    this.gain = opts.gain;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.muted ? 0 : this.gain, this.ctx.currentTime, 0.02);
    }
    if (this.voicePolish !== opts.voicePolish) {
      this.voicePolish = opts.voicePolish;
      this.rewireChain();
    }
  }

  public getOutputStream(): MediaStream | null {
    if (!this.destination) return null;
    return this.destination.stream;
  }

  /** Returns normalized 0..1 RMS audio level for studio VU meter */
  public getLevel(): number {
    if (!this.analyser || this.muted) return 0;
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = (this.timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    return Math.min(1, rms * 3.8);
  }

  public dispose(): void {
    this.micSource?.disconnect();
    this.sysSource?.disconnect();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
