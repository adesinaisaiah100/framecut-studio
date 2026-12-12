/**
 * Broadcast-grade Web Audio API studio mixer with isolated Mic and System/Tab signal chains.
 *
 * Mic chain: MediaStreamAudioSource -> [80Hz HPF -> Gentle Compressor] -> micGain -> Analyser -> masterGain -> destination
 * System chain: MediaStreamAudioSource -> flat systemGain -> masterGain -> destination
 * Keepalive: Silent ConstantSourceNode -> destination (prevents MediaRecorder stalls/drift when muted)
 */
export class AudioMixer {
  private ctx: AudioContext | null = null;

  private micStream: MediaStream | null = null;
  private systemStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private sysSource: MediaStreamAudioSourceNode | null = null;

  private highPass: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private micGain: GainNode | null = null;
  private systemGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;

  private keepaliveSource: ConstantSourceNode | null = null;
  private keepaliveGain: GainNode | null = null;

  private timeData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(512));
  private smoothedMicLevel = 0;

  private micMuted = false;
  private noiseFilterEnabled = true;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      this.highPass = ctx.createBiquadFilter();
      this.highPass.type = 'highpass';
      this.highPass.frequency.value = 80;
      this.highPass.Q.value = 0.707;

      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -20;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.14;

      this.micGain = ctx.createGain();
      this.micGain.gain.value = this.micMuted ? 0 : 1;

      this.systemGain = ctx.createGain();
      this.systemGain.gain.value = 1;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = 1;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.72;
      this.timeData = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));

      this.destination = ctx.createMediaStreamDestination();

      // Wire shared downstream output buses
      this.analyser.connect(this.masterGain);
      this.systemGain.connect(this.masterGain);
      this.masterGain.connect(this.destination);

      // Silent keepalive keeps MediaStreamAudioDestinationNode emitting steady frames
      if (typeof ctx.createConstantSource === 'function') {
        this.keepaliveSource = ctx.createConstantSource();
        this.keepaliveSource.offset.value = 0;
        this.keepaliveGain = ctx.createGain();
        this.keepaliveGain.gain.value = 0;
        this.keepaliveSource.connect(this.keepaliveGain);
        this.keepaliveGain.connect(this.destination);
        this.keepaliveSource.start();
      }
    }

    return this.ctx;
  }

  public async ensureReady(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume failure if called outside user gesture
      }
    }
  }

  private rewireMicChain(): void {
    if (!this.micSource || !this.highPass || !this.compressor || !this.micGain || !this.analyser) {
      return;
    }
    try {
      this.micSource.disconnect();
      this.highPass.disconnect();
      this.compressor.disconnect();
      this.micGain.disconnect();
    } catch {
      // Ignore disconnect errors on unlinked nodes
    }

    if (this.noiseFilterEnabled) {
      this.micSource.connect(this.highPass);
      this.highPass.connect(this.compressor);
      this.compressor.connect(this.micGain);
    } else {
      this.micSource.connect(this.micGain);
    }
    this.micGain.connect(this.analyser);
  }

  public setMicStream(stream: MediaStream | null): void {
    try {
      this.micSource?.disconnect();
    } catch {
      // Ignore disconnect error
    }
    this.micSource = null;
    this.micStream = null;
    this.smoothedMicLevel = 0;

    if (!stream || stream.getAudioTracks().length === 0) {
      return;
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);
    this.rewireMicChain();
  }

  public setSystemStream(stream: MediaStream | null): void {
    try {
      this.sysSource?.disconnect();
    } catch {
      // Ignore disconnect error
    }
    this.sysSource = null;
    this.systemStream = null;

    if (!stream || stream.getAudioTracks().length === 0) {
      return;
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    this.systemStream = stream;
    this.sysSource = ctx.createMediaStreamSource(stream);
    this.sysSource.connect(this.systemGain!);
  }

  public setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    if (muted) {
      this.smoothedMicLevel = 0;
    }
    if (this.micGain && this.ctx) {
      this.micGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.015);
    }
  }

  public setNoiseFilterEnabled(enabled: boolean): void {
    if (this.noiseFilterEnabled === enabled) return;
    this.noiseFilterEnabled = enabled;
    this.rewireMicChain();
  }

  public hasSystemAudio(): boolean {
    if (!this.sysSource || !this.systemStream) return false;
    return this.systemStream.getAudioTracks().some((t) => t.readyState === 'live');
  }

  public hasMicAudio(): boolean {
    if (!this.micSource || !this.micStream) return false;
    return this.micStream.getAudioTracks().some((t) => t.readyState === 'live');
  }

  /**
   * Returns smoothed 0..1 RMS microphone level for studio VU metering.
   */
  public getMicLevel(): number {
    if (!this.analyser || !this.micSource || this.micMuted) {
      this.smoothedMicLevel = 0;
      return 0;
    }
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = (this.timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    const instant = Math.min(1, rms * 4.2);
    this.smoothedMicLevel = this.smoothedMicLevel * 0.4 + instant * 0.6;
    return Math.max(0, Math.min(1, this.smoothedMicLevel));
  }

  public getMixedStream(): MediaStream {
    this.ensureContext();
    return this.destination!.stream;
  }

  public dispose(): void {
    try {
      this.keepaliveSource?.stop();
    } catch {
      // Ignore already-stopped source
    }
    try {
      this.keepaliveSource?.disconnect();
      this.keepaliveGain?.disconnect();
      this.micSource?.disconnect();
      this.sysSource?.disconnect();
      this.highPass?.disconnect();
      this.compressor?.disconnect();
      this.micGain?.disconnect();
      this.systemGain?.disconnect();
      this.masterGain?.disconnect();
      this.analyser?.disconnect();
    } catch {
      // Ignore disconnect errors during teardown
    }

    this.keepaliveSource = null;
    this.keepaliveGain = null;
    this.micSource = null;
    this.sysSource = null;
    this.micStream = null;
    this.systemStream = null;
    this.destination = null;

    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
