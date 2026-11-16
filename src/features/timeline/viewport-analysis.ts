import type {
  Analysis,
  AudioSnapshot,
  DesktopClient,
} from "../../lib/contracts";
import { LatestRequest, type Range } from "./model";
type Request = { view: Range; spectral: boolean; fftSize: number; zeroPadding?: number; pixels?: number; debounceMs?: number };
type Work = () => Promise<Analysis>;
// One running analysis across file remounts; pending work is replaced, never accumulated.
const queue = new LatestRequest<Work, Analysis>((run) => run());
let cancellation: Promise<unknown> | undefined;
export function overviewAnalysis(audio: AudioSnapshot): Analysis {
  return {
    start: 0,
    end: audio.duration,
    peaks: audio.peaks,
    spectrum: null,
    channelAnalyses: audio.channelPeaks?.map((peaks) => ({
      start: 0,
      end: audio.duration,
      peaks,
      spectrum: null,
    })),
  };
}
/** Owns debounce, exact-range reuse, stale replies and a bounded numeric-payload cache. */
export class ViewportAnalysis {
  private running = false;
  private epoch = 0;
  private requested = false;
  private timer?: ReturnType<typeof setTimeout>;
  private cache = new Map<string, Analysis>();
  constructor(
    private client: Pick<DesktopClient, "analyze" | "cancelAnalysis">,
    private fileId: string,
    private audio: AudioSnapshot,
  ) {}
  request(request: Request, receive: (value: Analysis | Error) => void) {
    this.cancel();
    const epoch = this.epoch;
    const { view, spectral, fftSize, zeroPadding = 1 } = request;
    const pixels = spectral ? Math.max(128, Math.min(4096, Math.ceil((request.pixels ?? 1024) / 128) * 128)) : 1024;
    if (!spectral && view[0] === 0 && view[1] === this.audio.duration) {
      receive(overviewAnalysis(this.audio));
      return;
    }
    const key = `${view[0]}/${view[1]}/${spectral}/${fftSize}/${zeroPadding}/${pixels}`;
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      receive(cached);
      return;
    }
    const run = () => queue.request(
          async () => {
            // A delayed cancel IPC must never cancel the replacement analysis, even across files.
            if (cancellation) await cancellation;
            if (epoch !== this.epoch) throw new Error("Obsolete viewport");
            this.running = true;
            return this.client.analyze(this.fileId, ...view, pixels, spectral, fftSize, zeroPadding)
              .finally(() => { this.running = false; });
          },
          (value) => {
            if (!(value instanceof Error)) {
              this.cache.set(key, value);
              const bytes = () =>
                [...this.cache.values()].reduce(
                  (n, v) => n + analysisBytes(v),
                  0,
                );
              while (this.cache.size > 4 || bytes() > 64 * 1024 * 1024)
                this.cache.delete(this.cache.keys().next().value!);
            }
            receive(value);
          },
        );
    // Opening a file has no gesture to coalesce. Only later viewport movement waits.
    if (!this.requested) {
      this.requested = true;
      run();
    } else {
      this.timer = setTimeout(run, Math.max(0, Math.min(1000, request.debounceMs ?? 40)));
    }
  }
  cancel() {
    this.epoch++;
    clearTimeout(this.timer);
    queue.cancel();
    if (this.running) {
      this.running = false;
      const pending = this.client.cancelAnalysis?.().catch(() => {});
      if (pending) {
        const barrier = cancellation ? Promise.all([cancellation, pending]) : pending;
        cancellation = barrier;
        void barrier.finally(() => { if (cancellation === barrier) cancellation = undefined; });
      }
    }
  }
  dispose() {
    this.cancel();
    this.cache.clear();
  }
}

function analysisBytes(value: Analysis): number {
  return (
    value.peaks.length * 16 +
    (value.spectrum?.magnitudes instanceof Uint8Array ? value.spectrum.magnitudes.byteLength : (value.spectrum?.magnitudes.length ?? 0) * 8) +
    (value.channelAnalyses ?? []).reduce((n, v) => n + analysisBytes(v), 0)
  );
}
