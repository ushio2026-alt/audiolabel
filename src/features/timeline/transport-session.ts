import type { DesktopClient, Playback } from "../../lib/contracts";
import { errorText } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import type { ListeningSession } from "./listening-session";
import type { Range } from "./model";

const deviceCommands = new WeakMap<object, Promise<unknown>>();
const emptyMeter = { channels: 0, peaks: [0, 0], levels: [0, 0] };
/** Owns playback origin, serialized device commands, polling and stale responses. */
export class TransportSession {
  private state = {
    position: 0,
    showIdlePlayhead: false,
    nextPosition: null as number | null,
    playing: false,
    starting: false,
    error: "",
    meter: emptyMeter,
  };
  private origin = 0;
  private nextPlayback?: { range: Range; position: number; channels?: number[] };
  pauseOnSelectionChange = false;
  private channels?: number[];
  private generation = 0;
  private disposed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private stopping?: Promise<void>;
  private listeners = new Set<() => void>();
  loop = false;
  constructor(
    private client: Pick<DesktopClient, "play" | "stop" | "playback">,
    private fileId: string,
    private duration: number,
    private listening?: Pick<ListeningSession, "preparePlayback" | "finishPlayback">,
  ) {}
  activate() {
    this.disposed = false;
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(patch: Partial<typeof this.state>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private command(run: () => Promise<void>) {
    const previous = deviceCommands.get(this.client) ?? Promise.resolve();
    const next = previous.then(run, run);
    deviceCommands.set(
      this.client,
      next.catch(() => {}),
    );
    return next;
  }
  private invalidate() {
    clearTimeout(this.timer);
    return ++this.generation;
  }
  async stop(rewind = true) {
    const version = this.invalidate();
    this.listening?.finishPlayback();
    this.publish({
      playing: false,
      starting: false,
      nextPosition: null,
      meter: emptyMeter,
      ...(this.nextPlayback ? { position: this.nextPlayback.position } : rewind ? { position: this.origin } : {}),
    });
    try {
      if (!this.stopping) {
        const pending = this.command(() => this.client.stop());
        this.stopping = pending;
        void pending
          .finally(() => {
            if (this.stopping === pending) this.stopping = undefined;
          })
          .catch(() => {});
      }
      await this.stopping;
    } catch (e) {
      if (version === this.generation) this.publish({ error: errorText(e) });
    }
  }
  /** A selection edits the next audition, never the running stream's bounds. */
  select(range: Range, channels?: number[]) {
    this.stage(range, Math.min(...range), channels, false);
  }
  seek(position: number, range: Range = [position, position]) {
    const channels = this.nextPlayback ? this.nextPlayback.channels : this.channels;
    this.stage(range, position, channels, true);
  }
  private stage(range: Range, position: number, channels: number[] | undefined, showIdlePlayhead: boolean) {
    if (this.disposed || !Number.isFinite(position) || !range.every(Number.isFinite)) return;
    const clamp = (value: number) => Math.max(0, Math.min(this.duration, value));
    const bounded: Range = [clamp(Math.min(...range)), clamp(Math.max(...range))];
    position = clamp(position);
    const active = this.state.playing || this.state.starting;
    this.nextPlayback = { range: bounded, position, channels: channels ? [...channels] : undefined };
    if (active && !this.pauseOnSelectionChange) {
      // Extending the far edge only changes nextPlayback, not the running cursor.
      if (this.state.nextPosition !== position || this.state.showIdlePlayhead !== showIdlePlayhead)
        this.publish({ nextPosition: position, showIdlePlayhead });
      return;
    }
    if (active) void this.stop(false);
    this.origin = position;
    this.publish({ position, nextPosition: null, showIdlePlayhead });
  }
  beginSelection() {
    if (this.pauseOnSelectionChange && (this.state.playing || this.state.starting))
      void this.stop(false);
  }
  async toggle(selection: Range, channels?: number[]) {
    if (this.state.playing || this.state.starting) return this.stop();
    return this.play(selection, channels);
  }
  /** Audition a boundary without changing the annotation selection or starting a second player. */
  async audition(selection: Range, edge: "start" | "end", padding: number, channels?: number[]) {
    if (this.disposed || !selection.every(Number.isFinite) || selection[1] <= selection[0] ||
      !Number.isFinite(padding) || padding <= 0) return;
    const boundary = selection[edge === "start" ? 0 : 1];
    const range: Range = [Math.max(0, boundary - padding), Math.min(this.duration, boundary + padding)];
    if (range[1] <= range[0]) return;
    const stopping = this.stop(false);
    const version = this.generation;
    await stopping;
    if (this.disposed || version !== this.generation) return;
    this.nextPlayback = undefined;
    this.publish({ position: range[0], nextPosition: null });
    await this.play(range, channels, selection);
  }
  async play(selection: Range, channels?: number[], gainSelection?: Range) {
    if (this.disposed || this.state.playing || this.state.starting) return;
    const pending = this.nextPlayback;
    if (pending) {
      selection = pending.range;
      channels = pending.channels;
    }
    // Omitted channels retain the API's all-channel default; an explicit empty set never plays.
    if (channels?.length === 0) {
      this.publish({ error: t("请至少选择一个通道后播放。") });
      return;
    }
    this.nextPlayback = undefined;
    this.channels = channels ? [...channels] : undefined;
    const ranged = selection[1] > selection[0];
    const position = pending?.position ?? this.state.position;
    const start = ranged
      ? position >= selection[0] && position < selection[1]
        ? position
        : selection[0]
      : position >= this.duration
        ? 0
        : position;
    const end = ranged ? selection[1] : this.duration;
    this.origin = start;
    const version = this.invalidate();
    this.publish({ starting: true, showIdlePlayhead: false, position: start, nextPosition: null, error: "", meter: emptyMeter });
    try {
      this.stopping = undefined;
      // A boundary audition has extra padding. Apply gain only inside the original selection.
      if (this.listening) await this.listening.preparePlayback(gainSelection ?? selection);
      if (version !== this.generation || this.disposed) return;
      await this.command(async () => {
        if (version === this.generation && !this.disposed)
          await (channels
            ? this.client.play(this.fileId, start, end, channels)
            : this.client.play(this.fileId, start, end));
      });
      if (version !== this.generation || this.disposed) return;
      this.publish({ playing: true, starting: false });
      const poll = async () => {
        try {
          const status: Playback = await this.client.playback();
          if (version !== this.generation || this.disposed) return;
          this.publish({
            position: Math.max(ranged ? selection[0] : start, Math.min(end, status.position)),
            meter: {
              channels: status.outputChannels ?? 0,
              peaks: status.channelPeaks ?? [0, 0],
              levels: status.channelRms ?? [0, 0],
            },
          });
          if (status.error) {
            this.publish({ error: status.error });
            await this.stop(false);
            return;
          }
          if (!status.playing) {
            if (this.loop) {
              await this.command(() =>
                version === this.generation && !this.disposed
                  ? this.client.play(
                      this.fileId,
                      ranged ? selection[0] : start,
                      end,
                      channels,
                    )
                  : Promise.resolve(),
              );
              if (version !== this.generation || this.disposed) return;
            } else {
              this.listening?.finishPlayback();
              // A short clip may finish before the first poll. Keep its final meter frame visible.
              this.publish({
                playing: false,
                position: this.nextPlayback?.position ?? (ranged ? end : this.origin),
                showIdlePlayhead: this.nextPlayback ? this.state.showIdlePlayhead : ranged,
                nextPosition: null,
              });
              await this.command(() => this.client.stop());
              if (version === this.generation && !this.disposed)
                this.timer = setTimeout(() => {
                  if (version === this.generation)
                    this.publish({ meter: emptyMeter });
                }, 150);
              return;
            }
          }
          this.timer = setTimeout(poll, 60);
        } catch (e) {
          if (version === this.generation) {
            this.publish({ error: errorText(e) });
            await this.stop(false);
          }
        }
      };
      this.timer = setTimeout(poll, 60);
    } catch (e) {
      if (version === this.generation) {
        this.listening?.finishPlayback();
        this.nextPlayback ??= pending;
        this.publish({
          error: errorText(e),
          starting: false,
          playing: false,
          meter: emptyMeter,
        });
      }
    }
  }
  dispose() {
    this.disposed = true;
    void this.stop(false);
    this.state = {
      ...this.state,
      playing: false,
      starting: false,
      nextPosition: null,
      meter: emptyMeter,
    };
    this.listeners.clear();
  }
}
