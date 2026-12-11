import { describe, expect, it } from "vitest";
import { layoutMarkers, markersInView, markerTone, type Marker } from "./marker-layout";
const marker = (
  index: number,
  start: number,
  end: number,
  text = "大头大头",
): Marker => ({
  index,
  row: { start_sec: String(start), end_sec: String(end), wake_word: text },
});
const measure = (text: string) => text.length * 12;
const layout = (
  markers: Marker[],
  width = 600,
  selected: number | null = null,
) => layoutMarkers(markers, [0, 8], width, selected, measure, "标注");
describe("floating annotation labels", () => {
  it("counts only fully offscreen intervals and preserves the displayed markers' order", () => {
    const rows = [[5, 6], [1, 2], [3, 3.5], [0, 1], [2, 3], [4, 5], [4.1, 5]]
      .map(([start, end], i) => marker(i, start, end).row);
    const result = markersInView(rows, [2, 4]);
    expect([result.before, result.after]).toEqual([1, 2]);
    expect(result.visible.map(m => m.index)).toEqual([1, 4, 2, 5]);
    expect(markersInView(rows, [0, 6])).toMatchObject({ before: 0, after: 0 });
  });
  it("counts all neighbors by time even when some overlap or share boundaries", () => {
    const rows = [[10, 11], [2, 5], [0, 8], [1, 1.5], [2, 5], [4, 3]]
      .map(([start, end], i) => marker(i, start, end).row);
    expect(markersInView(rows, [0, 12], 1)).toMatchObject({ before: 2, after: 2 });
    expect(markersInView(rows, [3, 4], 4)).toMatchObject({ before: 3, after: 1 });
    expect(markersInView(rows, [3, 4])).toMatchObject({ before: 1, after: 1 });
  });
  it("keeps a short interval readable without changing its saved times", () => {
    const source = marker(0, 4.3, 4.39);
    const { labels } = layout([source]);
    expect(labels[0].width).toBeGreaterThan(88);
    expect(labels[0].anchor).toBeCloseTo(322.5);
    expect(source.row).toEqual({
      start_sec: "4.3",
      end_sec: "4.39",
      wake_word: "大头大头",
    });
  });
  it("prioritizes a selected dense annotation even beyond the drawing budget", () => {
    const markers = Array.from({ length: 150 }, (_, i) => marker(i, 1, 2));
    const result = layout(markers, 600, 149);
    expect(result.labels.map((m) => m.index)).toEqual([149]);
    expect(result.boundaries).toHaveLength(100);
    expect(result.boundaries.some((m) => m.index === 149)).toBe(true);
    expect(result.hidden).toHaveLength(149);
  });
  it("clamps edge labels and aggregates pixel collisions even if times do not overlap", () => {
    const result = layout(
      [marker(0, 0, 0.01), marker(1, 0.02, 0.03), marker(2, 7.99, 8)],
      320,
    );
    expect(result.hidden.map((m) => m.index)).toContain(1);
    for (const m of result.labels) {
      expect(m.left).toBeGreaterThanOrEqual(4);
      expect(m.left + m.width).toBeLessThanOrEqual(320 - 58 - 4);
    }
    for (let i = 1; i < result.labels.length; i++)
      expect(
        result.labels[i].left -
          (result.labels[i - 1].left + result.labels[i - 1].width),
      ).toBeGreaterThanOrEqual(6);
  });
  it("uses an overflow entry instead of negative width in very narrow plots", () => {
    const result = layout([marker(0, 1, 2), marker(1, 2, 3)], 70, 1);
    expect(result.labels).toHaveLength(0);
    expect(result.hidden).toHaveLength(2);
  });
  it("keeps colors stable through row reorder and equivalent Unicode spelling", () => {
    expect(markerTone(marker(0, 0, 1, "café").row)).toBe(
      markerTone(marker(42, 2, 3, "cafe\u0301").row),
    );
  });
});

it("reserves space for counts only on the selection and honors its width limit during collision detection", () => {
  const markers = [marker(0, 1, 2), marker(1, 2.7, 3), marker(2, 7, 8)];
  const plain = layout(markers, 600, 0);
  const withCounts = layoutMarkers(markers, [0, 8], 600, 0, measure, "标注", 80, 160);
  expect(plain.labels.map(m => m.index)).toEqual([0, 1, 2]);
  expect(withCounts.labels.map(m => m.index)).toEqual([0, 2]);
  expect(withCounts.labels[0].width).toBe(160);
  expect(withCounts.labels[1].width).toBe(plain.labels[2].width);
});
