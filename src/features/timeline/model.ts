import { errorText } from "../../lib/errors";
import { axisDivisions, axisTickGap } from "./axis-ticks";
export type Range = [number, number];
export function constrainView(
  start: number,
  end: number,
  duration: number,
): Range {
  if (!Number.isFinite(duration) || duration <= 0) return [0, 0];
  if (![start, end].every(Number.isFinite)) return [0, duration];
  const width = Math.min(
    duration,
    Math.max(Math.min(0.01, duration), end - start),
  );
  const left = Math.max(0, Math.min(duration - width, start));
  return [left, left + width];
}
export function zoomView(view: Range, factor: number, duration: number): Range {
  const center = (view[0] + view[1]) / 2;
  const half = ((view[1] - view[0]) * factor) / 2;
  return constrainView(center - half, center + half, duration);
}
export function timeAt(fraction: number, view: Range): number {
  return view[0] + Math.max(0, Math.min(1, fraction)) * (view[1] - view[0]);
}
// A one-pixel boundary occupies the last addressable column, not the pixel beyond it.
// Only snap to an actual file limit, never to a cropped viewport edge.
export function fileEdgeAt(offset: number, width: number, view: Range, duration: number) {
  if (width <= 2) return;
  if (view[0] === 0 && offset < 1) return 0;
  if (view[1] === duration && offset >= width - 1) return duration;
}
export function fractionAt(time: number, view: Range): number {
  return (time - view[0]) / (view[1] - view[0]);
}
export function timeText(time: number): string {
  return Number.isFinite(time) ? time.toFixed(3) : "—";
}

/** Serial latest-request queue: bounded work, stale results never reach a view. */
export class LatestRequest<I, O> {
  private pending?: {
    value: I;
    version: number;
    receive: (value: O | Error) => void;
  };
  private active = false;
  private version = 0;
  constructor(private run: (value: I) => Promise<O>) {}
  request(value: I, receive: (value: O | Error) => void) {
    this.pending = { value, receive, version: ++this.version };
    void this.drain();
  }
  cancel() {
    this.version++;
    this.pending = undefined;
  }
  private async drain() {
    if (this.active) return;
    this.active = true;
    while (this.pending) {
      const request = this.pending;
      this.pending = undefined;
      let result: O | Error;
      try {
        result = await this.run(request.value);
      } catch (e) {
        result = new Error(errorText(e));
      }
      if (request.version === this.version) request.receive(result);
    }
    this.active = false;
  }
}

export type TimeTick = {
  time: number;
  fraction: number;
  major: boolean;
  label: string;
};
/** One bounded tick model is consumed by both the ruler and canvas. */
export function timeTicks(
  view: Range,
  pixels: number,
  requestedStep = 0,
): TimeTick[] {
  const span = view[1] - view[0];
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const target = span / Math.max(1, Math.floor(pixels / 72));
  const power = 10 ** Math.floor(Math.log10(target));
  const step =
    requestedStep > 0
      ? requestedStep * Math.max(1, Math.ceil(span / 100 / requestedStep))
      : Math.max(
          1e-6,
          ([1, 2, 5, 10].find((n) => n * power >= target) ?? 10) * power,
        );
  const minor = step / 5,
    first = Math.ceil(view[0] / minor - 1e-8),
    last = Math.floor(view[1] / minor + 1e-8);
  const precision = Math.max(1, Math.min(6, -Math.floor(Math.log10(step))));
  return Array.from(
    { length: Math.min(500, Math.max(0, last - first + 1)) },
    (_, i) => {
      const index = first + i,
        time = index * minor;
      return {
        time,
        fraction: fractionAt(time, view),
        major: index % 5 === 0,
        label: time.toFixed(precision),
      };
    },
  );
}
export function clockText(time: number): string {
  if (!Number.isFinite(time)) return "—";
  const ms = Math.round(Math.max(0, time) * 1000);
  return `${Math.floor(ms / 60000)}:${(Math.floor(ms / 1000) % 60).toString().padStart(2, "0")}.${(ms % 1000).toString().padStart(3, "0")}`;
}
export function parseTime(text: string): number {
  const parts = text.trim().split(":");
  if (
    !parts.length ||
    parts.length > 3 ||
    parts.some((p) => !/^\d+(\.\d+)?$/.test(p))
  )
    return NaN;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
export function amplitudeTicks(
  zoom: number,
  pixels: number,
  scale: "linear" | "db" = "db",
  gap = axisTickGap,
) {
  if (scale === "linear") {
    const divisions = axisDivisions(pixels, gap);
    return Array.from({ length: divisions + 1 }, (_, i) => {
      const fraction = i / divisions;
      const value = (1 - 2 * fraction) / zoom;
      return { fraction, label: `${value > 0 ? "+" : ""}${+value.toFixed(6)}` };
    });
  }
  const result = [{ fraction: 0.5, label: "−∞" }];
  // Keep familiar 6 dB landmarks stable, then fill available space with finer ticks.
  const candidates = [
    ...new Set([
      ...Array.from({ length: 11 }, (_, i) => -i * 6),
      ...Array.from({ length: 21 }, (_, i) => -i * 3),
      ...(pixels >= 400 ? Array.from({ length: 61 }, (_, i) => -i) : []),
    ]),
  ];
  for (const db of candidates) {
    const fraction = (1 - 10 ** (db / 20) * zoom) / 2;
    if (
      fraction >= 0 &&
      result.every((tick) => Math.abs(tick.fraction - fraction) * pixels >= gap)
    ) {
      result.push(
        { fraction, label: String(db) },
        { fraction: 1 - fraction, label: String(db) },
      );
    }
  }
  return result.sort((a, b) => a.fraction - b.fraction);
}
