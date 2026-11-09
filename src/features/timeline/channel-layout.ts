import type { ViewMode } from "./AudioCanvas";

export type ChannelMove = "up" | "down" | "top" | "bottom";
/** Presentation uses source-channel identities; reordering never changes audio routing. */
export class ChannelLayout {
  private listeners = new Set<() => void>();
  private state: { order: number[]; modes: ViewMode[] };
  constructor(private channels: number, private defaultMode: ViewMode) {
    this.state = this.initial();
  }
  private initial() {
    return { order: Array.from({ length: this.channels }, (_, i) => i), modes: Array<ViewMode>(this.channels).fill(this.defaultMode) };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(state: typeof this.state) {
    this.state = state;
    this.listeners.forEach(listener => listener());
  }
  configureMode(mode: ViewMode) {
    if (mode === this.defaultMode) return;
    this.defaultMode = mode;
    this.publish({ ...this.state, modes: Array<ViewMode>(this.channels).fill(mode) });
  }
  resetOrder() { this.publish({ ...this.state, order: this.initial().order }); }
  setMode(channel: number, mode: ViewMode) {
    if (!this.state.order.includes(channel) || this.state.modes[channel] === mode) return;
    this.publish({ ...this.state, modes: this.state.modes.map((old, i) => i === channel ? mode : old) });
  }
  move(channel: number, move: ChannelMove) {
    const index = this.state.order.indexOf(channel);
    if (index < 0) return;
    const target = move === "top" ? 0 : move === "bottom" ? this.channels - 1 : index + (move === "up" ? -1 : 1);
    if (target === index || target < 0 || target >= this.channels) return;
    const order = [...this.state.order];
    order.splice(index, 1);
    order.splice(target, 0, channel);
    this.publish({ ...this.state, order });
  }
  range(first: number, last: number) {
    const a = this.state.order.indexOf(first), b = this.state.order.indexOf(last);
    if (a < 0 || b < 0) return [];
    return this.state.order.slice(Math.min(a, b), Math.max(a, b) + 1).sort((x, y) => x - y);
  }
}
