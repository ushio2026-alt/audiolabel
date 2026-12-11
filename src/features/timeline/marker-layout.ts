import type { Row } from "../../lib/contracts";
import type { Range } from "./model";
export type MarkerStyle = { opacity: number; radius: number; maxWidth: number };
export const defaultMarkerStyle: MarkerStyle = { opacity: 100, radius: 5, maxWidth: 220 };
export type Marker = { row: Row; index: number; label?: string };
export type PlacedMarker = Marker & {
  left: number;
  width: number;
  anchor: number;
};
export const markerLabel = (row: Row) => row.wake_word || "";
/** Count neighboring or offscreen annotations during the existing visibility scan. */
export function markersInView(rows: Row[], view: Range, relativeTo: number | null = null) {
  const selected = relativeTo === null ? undefined : rows[relativeTo];
  const selectedStart = Number(selected?.start_sec);
  const selectedEnd = Number(selected?.end_sec);
  const visible: Marker[] = [];
  let before = 0;
  let after = 0;
  rows.forEach((row, index) => {
    const start = Number(row.start_sec);
    const end = Number(row.end_sec);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return;
    if (end >= view[0] && start <= view[1]) visible.push({ row, index });
    if (selected && relativeTo !== null) {
      const order = start - selectedStart || end - selectedEnd || index - relativeTo;
      if (order < 0) before++;
      if (order > 0) after++;
    } else if (end < view[0]) before++;
    else if (start > view[1]) after++;
  });
  visible.sort((a, b) => Number(a.row.start_sec) - Number(b.row.start_sec) ||
    Number(a.row.end_sec) - Number(b.row.end_sec) || a.index - b.index);
  return { visible, before, after };
}
/** Stable identity cue for a label, independent of row order and file. */
export function markerTone(row: Row, label = markerLabel(row)) {
  let hash = 7;
  for (const char of label.normalize("NFC"))
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return (hash % 4) + 1;
}
/** Bounded single-row layout. Text width never changes the true time range. */
export function layoutMarkers(
  markers: Marker[],
  view: Range,
  width: number,
  selected: number | null,
  measure: (text: string) => number,
  fallback: string,
  selectedExtraWidth = 0,
  maxWidth = defaultMarkerStyle.maxWidth,
) {
  const active = markers.find((m) => m.index === selected);
  const candidates = (
    active ? [active, ...markers.filter((m) => m !== active)] : markers
  ).slice(0, 100);
  const prepared = candidates.map((m) => ({
    ...m,
    anchor: Math.max(
      0,
      Math.min(
        width,
        ((Number(m.row.start_sec) - view[0]) / (view[1] - view[0])) * width,
      ),
    ),
    width: Math.min(
      maxWidth,
      Math.max(88, Math.ceil(measure(m.label ?? (markerLabel(m.row) || fallback))) + 62 + (m === active ? selectedExtraWidth : 0)),
    ),
  }));
  function place(reserve: number) {
    const available = Math.max(0, width - reserve - 8);
    const placed: PlacedMarker[] = [];
    for (const m of prepared) {
      if (available < 88) break;
      const w = Math.min(m.width, available);
      const desired = Math.max(4, Math.min(m.anchor, width - reserve - 4 - w));
      // Keep labels near their anchor: overlap is collected rather than shifted across unrelated audio.
      if (
        placed.some(
          (p) => desired < p.left + p.width + 6 && desired + w + 6 > p.left,
        )
      )
        continue;
      placed.push({ ...m, left: desired, width: w });
    }
    return placed.sort((a, b) => a.left - b.left);
  }
  let labels = place(0);
  if (labels.length < markers.length) labels = place(58);
  const shown = new Set(labels.map((m) => m.index));
  return {
    labels,
    boundaries: candidates,
    hidden: markers.filter((m) => !shown.has(m.index)),
  };
}
