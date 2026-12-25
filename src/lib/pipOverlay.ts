// 带标题叠加的画中画：把 <video> 画面与左上角标题绘制到 canvas，
// 再以 canvas.captureStream() 作为独立隐藏 video 的流并请求系统画中画。
// 原生 PiP 窗口只显示 video 帧，无法附加 DOM，故通过此方式在画中画左上角显示片名。

export function canUsePipOverlay(): boolean {
  return (
    typeof document !== "undefined" &&
    "pictureInPictureEnabled" in document &&
    document.pictureInPictureEnabled === true &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function"
  );
}

export class PipOverlay {
  private canvas = document.createElement("canvas");
  private video = document.createElement("video");
  private raf = 0;
  private active = false;
  private title = "";
  private onExit: () => void;

  constructor(onExit: () => void) {
    this.onExit = onExit;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;
    this.video.addEventListener("leavepictureinpicture", () => this.cleanup());
  }

  get isActive(): boolean {
    return this.active;
  }

  setTitle(title: string) {
    this.title = title;
  }

  async start(source: HTMLVideoElement, title: string): Promise<boolean> {
    if (!canUsePipOverlay()) return false;
    this.title = title;
    const sw = source.videoWidth || 1280;
    const sh = source.videoHeight || 720;
    const scale = Math.min(1, 960 / sw);
    this.canvas.width = Math.max(2, Math.round(sw * scale));
    this.canvas.height = Math.max(2, Math.round(sh * scale));
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return false;

    const draw = () => {
      if (!this.active) return;
      if (source.readyState >= 2) {
        ctx.drawImage(source, 0, 0, this.canvas.width, this.canvas.height);
        this.drawTitle(ctx, this.title);
      }
      this.raf = requestAnimationFrame(draw);
    };
    this.active = true;
    draw();
    try {
      this.video.srcObject = this.canvas.captureStream(30);
      await this.video.play();
      await this.video.requestPictureInPicture();
      return true;
    } catch {
      this.cleanup();
      return false;
    }
  }

  private drawTitle(ctx: CanvasRenderingContext2D, title: string) {
    if (!title.trim()) return;
    const w = this.canvas.width;
    const fontSize = Math.max(14, Math.round(w * 0.026));
    const padX = Math.round(fontSize * 0.7);
    const padY = Math.round(fontSize * 0.42);
    const maxTextWidth = w * 0.72;
    let text = title;
    ctx.save();
    ctx.font = `600 ${fontSize}px -apple-system, "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = "top";
    while (text.length > 1 && ctx.measureText(text).width > maxTextWidth) {
      text = text.slice(0, -1);
    }
    if (text !== title) text = `${text.slice(0, -1)}…`;
    const boxW = ctx.measureText(text).width + padX * 2;
    const boxH = fontSize + padY * 2;
    const x = 10;
    const y = 10;
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    if (typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, boxH, Math.round(fontSize * 0.35));
      ctx.fill();
    } else {
      ctx.fillRect(x, y, boxW, boxH);
    }
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 3;
    ctx.fillText(text, x + padX, y + padY);
    ctx.restore();
  }

  async stop(): Promise<void> {
    if (document.pictureInPictureElement === this.video) {
      await document.exitPictureInPicture().catch(() => undefined);
    }
    this.cleanup();
  }

  private cleanup() {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.video.srcObject = null;
    this.onExit();
  }
}
