import type { Range } from "./model";
/** Bound one edge in sample coordinates, without swapping identities or collapsing the row. */
export function moveAnnotationBoundary(range: Range, edge: 0 | 1, time: number, duration: number, sampleRate: number, minimumMs: number): Range {
  if (![...range, time, duration, sampleRate, minimumMs].every(Number.isFinite) || sampleRate <= 0) return range;
  const length = Math.round(duration * sampleRate), minimum = Math.max(1, Math.ceil(minimumMs * sampleRate / 1000));
  if (length < minimum) return range;
  const target = Math.round(time * sampleRate);
  if (edge === 0) return [Math.max(0, Math.min(Math.round(range[1] * sampleRate) - minimum, target)) / sampleRate, range[1]];
  return [range[0], Math.min(length, Math.max(Math.round(range[0] * sampleRate) + minimum, target)) / sampleRate];
}
