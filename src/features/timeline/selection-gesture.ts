import type { Range } from "./model";

export type FrameClock = {
  request: (fn: () => void) => number;
  cancel: (id: number) => void;
};
const frames: FrameClock = {
  request: (fn) => requestAnimationFrame(fn),
  cancel: (id) => cancelAnimationFrame(id),
};
/** Local, frame-bounded preview; the document session receives only the final range. */
export class SelectionGesture {
  private anchor: number | undefined;
  private anchorX = 0;
  private dragging = false;
  private latest: Range | null = null;
  private frame: number | undefined;
  constructor(
    private preview: (range: Range | null) => void,
    private commit: (range: Range) => void,
    private clock = frames,
    private onDragStart: () => void = () => {},
  ) {}
  get active() {
    return this.anchor !== undefined;
  }
  begin(time: number, clientX: number) {
    this.cancel();
    this.anchor = time;
    this.anchorX = clientX;
    this.latest = [time, time];
  }
  move(time: number, clientX: number) {
    if (this.anchor === undefined) return;
    // Classify the physical gesture before snapping/zoom can amplify tiny motion.
    if (!this.dragging) {
      if (Math.abs(clientX - this.anchorX) < 4) return;
      this.dragging = true;
      this.onDragStart();
    }
    this.latest = [Math.min(this.anchor, time), Math.max(this.anchor, time)];
    if (this.frame === undefined)
      this.frame = this.clock.request(() => {
        this.frame = undefined;
        this.preview(this.latest);
      });
  }
  finish(time: number, clientX: number) {
    if (this.anchor === undefined) return;
    this.move(time, clientX);
    if (this.latest === null) return;
    const range = this.latest;
    this.cancel();
    this.commit(range);
    return range;
  }
  cancel() {
    if (this.frame !== undefined) this.clock.cancel(this.frame);
    this.frame = undefined;
    this.anchor = undefined;
    this.dragging = false;
    this.latest = null;
    this.preview(null);
  }
}
