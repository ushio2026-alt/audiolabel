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
  private latest: Range | null = null;
  private frame: number | undefined;
  constructor(
    private preview: (range: Range | null) => void,
    private commit: (range: Range) => void,
    private clock = frames,
  ) {}
  get active() {
    return this.anchor !== undefined;
  }
  begin(time: number) {
    this.cancel();
    this.anchor = time;
    this.latest = [time, time];
    this.preview(this.latest);
  }
  move(time: number) {
    if (this.anchor === undefined) return;
    this.latest = [Math.min(this.anchor, time), Math.max(this.anchor, time)];
    if (this.frame === undefined)
      this.frame = this.clock.request(() => {
        this.frame = undefined;
        this.preview(this.latest);
      });
  }
  finish(time: number) {
    if (this.anchor === undefined) return;
    this.move(time);
    const range = this.latest!;
    this.commit(range);
    this.cancel();
  }
  cancel() {
    if (this.frame !== undefined) this.clock.cancel(this.frame);
    this.frame = undefined;
    this.anchor = undefined;
    this.latest = null;
    this.preview(null);
  }
}
