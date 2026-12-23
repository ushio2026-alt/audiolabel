import type { DesktopClient, PlaybackMix } from "../../lib/contracts";
import { LatestRequest, type Range } from "./model";
import { t } from "../../lib/i18n";
function sameRange(a: Range | undefined, b: Range) {
  return a?.[0] === b[0] && a[1] === b[1];
}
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
  private state = { value: defaultMix, pending: false, error: "", playbackRange: null as Range | null };
  private applied = defaultMix;
  private disposed = false;
  private listeners = new Set<() => void>();
  private queue: LatestRequest<PlaybackMix, PlaybackMix>;
  private peak?: { generation: number; range: Range; result: Promise<number | null> };
  constructor(
    private client: Pick<DesktopClient, "configurePlayback" | "measureSelectionPeak">,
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
    this.peak = undefined;
    if (this.state.pending || this.state.playbackRange) this.publish({ pending: false, playbackRange: null });
  }
  syncSelection(generation: number, range: Range) {
    const { value } = this.state;
    if (value.selectionOnly && (value.selectionGeneration !== generation || !sameRange(value.selection, range)))
      this.update({ selectionGeneration: generation, selection: range });
  }

  // The native mixer retains just one measured range. Share it with the gain
  // panel, including an in-flight measurement, and retry after failures.
  measurePeak(generation: number, range: Range) {
    if (this.peak?.generation === generation && sameRange(this.peak.range, range)) return this.peak.result;
    const result = this.client.measureSelectionPeak(generation, range);
    this.peak = { generation, range, result };
    void result.catch(() => { if (this.peak?.result === result) this.peak = undefined; });
    return result;
  }

  private waitForMix() {
    if (!this.state.pending) return;
    return new Promise<void>((resolve, reject) => {
      const unsubscribe = this.subscribe(() => {
        if (this.state.pending) return;
        unsubscribe();
        if (this.state.error) reject(new Error(this.state.error));
        else resolve();
      });
    });
  }

  finishPlayback() {
    if (this.state.playbackRange) this.publish({ playbackRange: null });
  }

  // Start with the exact drawn selection, even if pointer-up never arrives.
  // A protected mix needs the native peak before the first output buffer.
  preparePlayback = async (range: Range) => {
    // The native mixer has one peak slot. Keep it paired with this stream,
    // including while playback is starting and between loop iterations.
    this.publish({ playbackRange: range });
    const { value } = this.state;
    if (!value.selectionOnly) return;
    const generation = value.selectionGeneration ?? 0;
    this.syncSelection(generation, range);
    const needsPeak = range[1] > range[0] && (value.fullScale || value.protectClipping);
    await Promise.all([this.waitForMix(), needsPeak && this.measurePeak(generation, range)]);
    if (this.disposed) return;
    const mix = this.state.value;
    if (mix.selectionOnly && (mix.selectionGeneration !== generation || !sameRange(mix.selection, range)))
      throw new Error(t("选区已变化，请重新播放。"));
  };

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
