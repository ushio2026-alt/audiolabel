import type { DesktopClient, PlaybackMix } from "../../lib/contracts";
import { LatestRequest } from "./model";
export const maxGainDb = 60;
export const defaultMix: PlaybackMix = {
  gainDb: 0,
  protectClipping: true,
  fullScale: false,
  selectionOnly: false,
  pan: 0,
  speed: 1,
  muted: false,
};
/** Owns requested/applied values and rollback; views never advertise failed output settings. */
export class ListeningSession {
  private state = { value: defaultMix, pending: false, error: "" };
  private applied = defaultMix;
  private disposed = false;
  private listeners = new Set<() => void>();
  private queue: LatestRequest<PlaybackMix, PlaybackMix>;
  constructor(
    client: Pick<DesktopClient, "configurePlayback">,
    onApplied: (value: PlaybackMix) => void,
  ) {
    this.queue = new LatestRequest(async (value) => {
      await client.configurePlayback(value);
      this.applied = value;
      if (!this.disposed) onApplied(value);
      return value;
    });
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(patch: Partial<typeof this.state>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  start() {
    this.disposed = false;
    this.update(this.state.value);
  }
  dispose() {
    this.disposed = true;
    this.queue.cancel();
  }
  update(patch: Partial<PlaybackMix>) {
    const value = { ...this.state.value, ...patch };
    if (
      ![value.gainDb, value.pan, value.speed].every(Number.isFinite) ||
      value.gainDb < -36 ||
      value.gainDb > maxGainDb ||
      Math.abs(value.pan) > 1 ||
      value.speed < 0.25 ||
      value.speed > 2
    ) {
      this.publish({ error: "监听参数超出允许范围" });
      return;
    }
    this.publish({ value, pending: true, error: "" });
    this.queue.request(value, (result) => {
      if (this.disposed) return;
      this.publish({
        value: result instanceof Error ? this.applied : result,
        pending: false,
        error: result instanceof Error ? result.message : "",
      });
    });
  }
}
