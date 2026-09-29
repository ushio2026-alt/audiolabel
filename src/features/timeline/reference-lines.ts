import type { Range } from "./model";

export type ReferenceLine = { id: number; time: number };
export type ReferenceSettings = { maxLines: number; unit: "milliseconds" | "seconds" | "samples" };
export const defaultReferences: ReferenceSettings = { maxLines: 2, unit: "milliseconds" };
export type ReferenceSnapshot = { lines: readonly ReferenceLine[]; armed: boolean };
/** A file-view owns one instance. Reference marks never enter annotation documents/history. */
export class ReferenceLines {
  private state: ReferenceSnapshot = { lines: [], armed: false };
  private nextId = 1;
  private limit = 2;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.state;
  private publish(state: ReferenceSnapshot) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }
  configure(limit: number) {
    this.limit = Number.isFinite(limit) ? Math.max(1, Math.min(20, Math.floor(limit))) : 2;
    if (this.state.lines.length > this.limit) this.publish({ ...this.state, lines: this.state.lines.slice(-this.limit) });
  }
  arm = () => this.publish({ ...this.state, armed: true });
  cancel = () => {
    if (!this.state.armed) return false;
    this.publish({ ...this.state, armed: false });
    return true;
  };
  clear = () => { this.publish({ lines: [], armed: false }); };
  place(time: number, duration: number, sampleRate: number) {
    if (!this.state.armed || !Number.isFinite(time) || !(duration > 0) || !(sampleRate > 0)) return false;
    const frame = Math.min(Math.round(duration * sampleRate), Math.max(0, Math.round(time * sampleRate)));
    const line = { id: this.nextId++, time: frame / sampleRate };
    this.publish({ lines: [...this.state.lines, line].slice(-this.limit), armed: false });
    return true;
  }
}
export function nearestReference(time: number, lines: readonly ReferenceLine[]) {
  let nearest: ReferenceLine | undefined;
  let distance = Infinity;
  for (const line of lines) {
    const gap = Math.abs(time - line.time);
    if (gap < distance) { distance = gap; nearest = line; }
  }
  return nearest ? { line: nearest, distance } : undefined;
}
export function referenceGaps(selection: Range, lines: readonly ReferenceLine[]) {
  if (!(selection[1] > selection[0]) || !lines.length) return [];
  return selection.map((time, index) => ({ edge: index === 0 ? "start" : "end", time, ...nearestReference(time, lines)! }));
}
export function formatReferenceGap(seconds: number, unit: ReferenceSettings["unit"], sampleRate: number) {
  if (unit === "samples") return String(Math.round(seconds * sampleRate));
  return String(+(seconds * (unit === "milliseconds" ? 1000 : 1)).toFixed(unit === "milliseconds" ? 3 : 6));
}
