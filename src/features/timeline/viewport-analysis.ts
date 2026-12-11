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
let queueOwner: ViewportAnalysis | undefined;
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
/** Owns debounce, covering-range reuse, stale replies and a bounded numeric-payload cache. */
export class ViewportAnalysis {
  private pending?: { key: string; receive: (value: Analysis | Error) => void };
  private running = false;
  private epoch = 0;
  private requested = false;
  private timer?: ReturnType<typeof setTimeout>;
  private cache = new Map<string, { request: Request; value: Analysis }>();
  constructor(
    private client: Pick<DesktopClient, "analyze" | "cancelAnalysis">,
    private fileId: string,
    private audio: AudioSnapshot,
  ) {}
  /** Read-only render lookup: a loaded wider view can follow navigation immediately. */
  preview(request: Request): Analysis | undefined {
    return this.covering(request, false)?.[1].value;
  }
  private covering(request: Request, adequate: boolean) {
    const pixels = request.spectral ? Math.max(128, Math.min(4096, Math.ceil((request.pixels ?? 1024) / 128) * 128)) : 1024;
    const span = request.view[1] - request.view[0], sample = 1 / this.audio.sampleRate;
    const bins = request.fftSize * (request.zeroPadding ?? 1) / 2 + 1;
    const columns = Math.max(4, Math.min(pixels, Math.floor(32 * 1024 * 1024 / this.audio.channels / bins)));
    // Match the native column budget and sample-aligned hop without reducing requested detail.
    const step = Math.max(1, Math.ceil(Math.round(span * this.audio.sampleRate) / (columns - 3))) * sample;
    return [...this.cache.entries()].filter(([, entry]) => {
      const { value, request: source } = entry;
      if (value.start > request.view[0] + sample / 2 || value.end < request.view[1] - sample / 2) return false;
      const tracks = value.channelAnalyses?.length ? value.channelAnalyses : [value];
      if (request.spectral && (!source.spectral || source.fftSize !== request.fftSize || (source.zeroPadding ?? 1) !== (request.zeroPadding ?? 1) || tracks.some(track => !track.spectrum))) return false;
      if (!adequate) return true;
      return tracks.every(track => track.peaks.length > 0 && (track.end - track.start) / track.peaks.length <= span / pixels + sample &&
        (!request.spectral || track.spectrum!.frameStep <= step + sample / 2));
    }).sort(([, a], [, b]) => {
      const spacing = (value: Analysis) => request.spectral ? (value.spectrum ?? value.channelAnalyses?.[0]?.spectrum)?.frameStep ?? Infinity : (value.end - value.start) / value.peaks.length;
      return spacing(a.value) - spacing(b.value);
    })[0];
  }
  request(request: Request, receive: (value: Analysis | Error) => void) {
    const { view, spectral, fftSize, zeroPadding = 1 } = request;
    const pixels = spectral ? Math.max(128, Math.min(4096, Math.ceil((request.pixels ?? 1024) / 128) * 128)) : 1024;
    const key = `${view[0]}/${view[1]}/${spectral}/${fftSize}/${zeroPadding}/${pixels}`;
    if (this.pending?.key === key) {
      this.pending.receive = receive;
      this.requested = true;
      return;
    }
    this.cancel();
    const epoch = this.epoch;
    if (!spectral && view[0] === 0 && view[1] === this.audio.duration) {
      receive(overviewAnalysis(this.audio));
      return;
    }
    const hit = this.cache.has(key) ? [key, this.cache.get(key)!] as const : this.covering(request, true);
    if (hit) {
      const [cachedKey, cached] = hit;
      this.cache.delete(cachedKey);
      this.cache.set(cachedKey, cached);
      receive(cached.value);
      return;
    }
    const pending = { key, receive };
    this.pending = pending;
    const run = () => {
      queueOwner = this;
      queue.request(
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
            this.cache.set(key, { request, value });
            const bytes = () =>
              [...this.cache.values()].reduce(
                (n, v) => n + analysisBytes(v.value),
                0,
              );
            while (this.cache.size > 4 || bytes() > 64 * 1024 * 1024) {
              // Keep a loaded full-file spectrum as a navigation fallback while the budget permits.
              const victim = [...this.cache].find(([candidate, entry]) => candidate !== key &&
                !(entry.request.spectral && entry.value.start === 0 && entry.value.end >= this.audio.duration));
              this.cache.delete(victim?.[0] ?? this.cache.keys().next().value!);
            }
          }
          this.pending = undefined;
          if (queueOwner === this) queueOwner = undefined;
          pending.receive(value);
        },
      );
    };
    // Opening a file has no gesture to coalesce. Only later viewport movement waits.
    if (!this.requested) {
      this.requested = true;
      run();
    } else {
      this.timer = setTimeout(run, Math.max(0, Math.min(1000, request.debounceMs ?? 40)));
    }
  }
  prepare(request: Request) {
    this.request(request, () => {});
    // If the mounted plot measures a different width, start its real request immediately.
    this.requested = false;
  }
  cancel() {
    this.epoch++;
    clearTimeout(this.timer);
    this.pending = undefined;
    if (queueOwner === this) {
      queue.cancel();
      queueOwner = undefined;
    }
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

type AnalysisClient = Pick<DesktopClient, "analyze" | "cancelAnalysis">;
type SpectrumLayout = Pick<Request, "pixels" | "fftSize" | "zeroPadding">;

/** Hands one opening analysis from the visible plot to its replacement in this window. */
export class OpeningSpectrum {
  private layout?: { session: ViewportAnalysis; settings: SpectrumLayout };
  private next?: { fileId: string; audio: AudioSnapshot; session: ViewportAnalysis };

  constructor(private client: AnalysisClient) {}

  attach(session: ViewportAnalysis, settings?: SpectrumLayout) {
    if (session === this.next?.session) this.next = undefined;
    this.layout = settings ? { session, settings } : undefined;
    return () => {
      if (this.layout?.session === session) this.layout = undefined;
    };
  }

  prepare = (fileId: string, audio: AudioSnapshot) => {
    this.next?.session.dispose();
    this.next = undefined;
    if (!this.layout || audio.duration <= 0) return;
    this.layout.session.cancel();
    const session = new ViewportAnalysis(this.client, fileId, audio);
    this.next = { fileId, audio, session };
    session.prepare({ ...this.layout.settings, spectral: true, view: [0, audio.duration] });
  };

  forFile(fileId: string, audio: AudioSnapshot) {
    const staged = this.next;
    return staged?.audio === audio && staged.fileId === fileId
      ? staged.session : new ViewportAnalysis(this.client, fileId, audio);
  }

  dispose() {
    this.next?.session.dispose();
    this.next = undefined;
    this.layout = undefined;
  }
}

function analysisBytes(value: Analysis): number {
  return (
    value.peaks.length * 16 +
    (value.spectrum?.magnitudes instanceof Uint8Array ? value.spectrum.magnitudes.byteLength : (value.spectrum?.magnitudes.length ?? 0) * 8) +
    (value.channelAnalyses ?? []).reduce((n, v) => n + analysisBytes(v), 0)
  );
}
