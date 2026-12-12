import demoPresenterUrl from '../assets/demo-presenter.jpg';

/**
 * Provides a realistic live-rendered Studio Test Presenter feed (using our photorealistic
 * portrait image with gentle breathing micro-motion) and a simulated App Demo Screen feed
 * so creators can test segmentation, light-wrap blending, cutout overlays, and recording
 * immediately even when no physical webcam or OS screen share is attached.
 */
export class DemoFeedController {
  private presenterCanvas: HTMLCanvasElement;
  private presenterCtx: CanvasRenderingContext2D;
  private presenterImg: HTMLImageElement;
  private presenterReady = false;

  private screenCanvas: HTMLCanvasElement;
  private screenCtx: CanvasRenderingContext2D;

  constructor() {
    this.presenterCanvas = document.createElement('canvas');
    this.presenterCanvas.width = 1280;
    this.presenterCanvas.height = 720;
    this.presenterCtx = this.presenterCanvas.getContext('2d')!;

    this.presenterImg = new Image();
    this.presenterImg.onload = () => {
      this.presenterReady = true;
      this.updatePresenterFrame(0);
    };
    this.presenterImg.src = demoPresenterUrl;

    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 1280;
    this.screenCanvas.height = 720;
    this.screenCtx = this.screenCanvas.getContext('2d')!;
    this.updateScreenFrame(0);
  }

  public getPresenterCanvas(): HTMLCanvasElement {
    return this.presenterCanvas;
  }

  public getScreenCanvas(): HTMLCanvasElement {
    return this.screenCanvas;
  }

  public isPresenterReady(): boolean {
    return this.presenterReady;
  }

  public updatePresenterFrame(timeSec: number): void {
    const w = this.presenterCanvas.width;
    const h = this.presenterCanvas.height;
    const ctx = this.presenterCtx;

    if (!this.presenterReady) {
      ctx.fillStyle = '#9aa0a6';
      ctx.fillRect(0, 0, w, h);
      return;
    }

    // Subtle lifelike camera breathing / micro-motion
    const breatheY = Math.sin(timeSec * 1.45) * 2.5;
    const swayX = Math.sin(timeSec * 0.72) * 2.0;
    const zoom = 1.018 + Math.sin(timeSec * 0.9) * 0.004;

    ctx.save();
    ctx.fillStyle = '#9ea4a8';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w * 0.5 + swayX, h * 0.5 + breatheY);
    ctx.scale(zoom, zoom);
    ctx.drawImage(this.presenterImg, -w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }

  /**
   * Renders a clean, animated studio slide / product walkthrough canvas
   * for testing Screen + Cutout Presenter mode without OS screen-share dialogs.
   */
  public updateScreenFrame(timeSec: number): void {
    const w = this.screenCanvas.width;
    const h = this.screenCanvas.height;
    const ctx = this.screenCtx;

    // Warm obsidian presentation deck background
    ctx.fillStyle = '#121418';
    ctx.fillRect(0, 0, w, h);

    // Subtle browser/app window chrome
    ctx.fillStyle = '#1a1d23';
    ctx.fillRect(36, 32, w - 72, h - 64);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(36, 32, w - 72, h - 64);

    // Window header bar
    ctx.fillStyle = '#20242c';
    ctx.fillRect(36, 32, w - 72, 44);
    const dotColors = ['#e85d56', '#e5a93c', '#38b87c'];
    dotColors.forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(62 + idx * 18, 54, 5.5, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = '#9aa0ab';
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.fillText('keynote-deck / Q4-product-launch.mdx', 132, 59);

    // Slide headline
    ctx.fillStyle = '#f3f2ee';
    ctx.font = '600 38px "Instrument Sans", sans-serif';
    ctx.fillText('Shipping Real-Time Video Matting', 84, 152);

    ctx.fillStyle = '#a0a6b1';
    ctx.font = '400 19px "Instrument Sans", sans-serif';
    ctx.fillText('Live bilateral matte refinement + Hollywood light wrap at 60 fps in WebGL2', 84, 188);

    // Animated real-time telemetry chart card
    ctx.fillStyle = '#15181e';
    ctx.beginPath();
    ctx.roundRect(84, 224, 680, 396, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.stroke();

    ctx.fillStyle = '#d4d7de';
    ctx.font = '600 15px "Instrument Sans", sans-serif';
    ctx.fillText('Pipeline Frame Latency (ms)', 114, 262);

    // Draw smooth animated curve
    ctx.save();
    ctx.beginPath();
    const chartLeft = 114;
    const chartTop = 296;
    const chartW = 620;
    const chartH = 260;

    for (let i = 0; i <= 48; i++) {
      const px = chartLeft + (i / 48) * chartW;
      const wave =
        Math.sin(i * 0.28 + timeSec * 1.6) * 26 +
        Math.cos(i * 0.14 - timeSec * 0.9) * 18;
      const py = chartTop + chartH * 0.56 - wave;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = '#e5a93c';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let g = 0; g < 4; g++) {
      const gy = chartTop + (g / 3) * chartH;
      ctx.beginPath();
      ctx.moveTo(chartLeft, gy);
      ctx.lineTo(chartLeft + chartW, gy);
      ctx.stroke();
    }
    ctx.restore();

    // Metrics footer inside chart
    const metrics = [
      { label: 'SEGMENTATION', val: '4.2 ms' },
      { label: 'BILATERAL + WRAP', val: '2.1 ms' },
      { label: 'OUTPUT FPS', val: '60.0 fps' },
    ];
    metrics.forEach((m, i) => {
      const mx = 114 + i * 215;
      ctx.fillStyle = '#7d8390';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(m.label, mx, 582);
      ctx.fillStyle = '#f3f2ee';
      ctx.font = '600 18px "JetBrains Mono", monospace';
      ctx.fillText(m.val, mx, 604);
    });

    // Right column bullet cards (leaving bottom-right breathing room for floating cutout presenter!)
    const cards = [
      { title: '01 · Light Wrap', desc: 'Bounces scene radiance onto edges' },
      { title: '02 · Spill Suppress', desc: 'Removes room fringe on fine hair' },
      { title: '03 · Color Match', desc: 'Harmonizes subject Kelvin & shadows' },
    ];
    cards.forEach((c, idx) => {
      const cy = 224 + idx * 96;
      ctx.fillStyle = '#15181e';
      ctx.beginPath();
      ctx.roundRect(796, cy, 404, 80, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.stroke();

      ctx.fillStyle = '#f3f2ee';
      ctx.font = '600 15px "Instrument Sans", sans-serif';
      ctx.fillText(c.title, 818, cy + 33);
      ctx.fillStyle = '#969ca8';
      ctx.font = '400 13px "Instrument Sans", sans-serif';
      ctx.fillText(c.desc, 818, cy + 56);
    });
  }
}
