import { expect, it, vi } from "vitest";
import { snapSelectionTime } from "./selection-snapping";
import { ReferenceLines, referenceGaps } from "./reference-lines";
import { SelectionGesture } from "./selection-gesture";

const references = [{ id: 1, time: 2 }, { id: 2, time: 7 }];
const rows = [{ start_sec: "2.02", end_sec: "5" }];

it("snaps from either side within six screen pixels and leaves distant points alone", () => {
  for (const time of [1.95, 2.05]) {
    expect(snapSelectionTime(time, [0, 10], 1000, 16000, { rows: [], references })).toBe(2);
  }
  for (const time of [1.93, 2.07]) {
    expect(snapSelectionTime(time, [0, 10], 1000, 16000, { rows: [], references })).toBe(time);
  }
});

it("keeps a screen-distance threshold when zooming or resizing", () => {
  const targets = { rows: [], references };
  expect(snapSelectionTime(2.04, [0, 10], 1000, 16000, targets)).toBe(2);
  expect(snapSelectionTime(2.04, [1, 3], 1000, 16000, targets)).toBe(2.04);
  expect(snapSelectionTime(2.04, [0, 10], 2000, 16000, targets)).toBe(2.04);
  expect(snapSelectionTime(2.04, [0, 10], 0, 16000, targets)).toBe(2.04);
});

it("allows independent switches and chooses the nearest enabled target", () => {
  expect(snapSelectionTime(2.01, [0, 10], 1000, 16000, { rows: [], references })).toBe(2);
  expect(snapSelectionTime(2.01, [0, 10], 1000, 16000, { rows, references: [] })).toBe(2.02);
  expect(snapSelectionTime(2.01, [0, 10], 1000, 16000, { rows: [], references: [] })).toBe(2.01);
  expect(snapSelectionTime(2.005, [0, 10], 1000, 16000, { rows, references })).toBe(2);
  expect(snapSelectionTime(2.018, [0, 10], 1000, 16000, { rows, references })).toBe(2.02);
  expect(snapSelectionTime(4.97, [0, 10], 1000, 16000, { rows, references })).toBe(5);
});

it.each([false, true])("aligns both boundaries of a completed selection (reverse=%s)", (reverse) => {
  const commit = vi.fn();
  const gesture = new SelectionGesture(vi.fn(), commit, { request: () => 1, cancel: () => {} });
  const snap = (time: number) => snapSelectionTime(time, [0, 10], 1000, 16000, { rows: [], references });
  gesture.begin(snap(reverse ? 7.03 : 1.97), reverse ? 703 : 197);
  gesture.finish(snap(reverse ? 1.97 : 7.03), reverse ? 197 : 703);
  expect(commit).toHaveBeenCalledExactlyOnceWith([2, 7]);
  expect(referenceGaps([2, 7], references).map(gap => gap.distance)).toEqual([0, 0]);
});

it("does not retain removed references or references owned by another file", () => {
  const lines = new ReferenceLines();
  lines.arm();
  lines.place(2, 10, 16000);
  const snap = (source: ReferenceLines) => snapSelectionTime(2.03, [0, 10], 1000, 16000, { rows: [], references: source.getSnapshot().lines });
  expect(snap(lines)).toBe(2);
  expect(snap(new ReferenceLines())).toBe(2.03);
  lines.clear();
  expect(snap(lines)).toBe(2.03);
});

it("retains source sample precision with snapping disabled or enabled", () => {
  expect(snapSelectionTime(2.01234, [0, 10], 1000, 1000, { rows: [], references: [] })).toBe(2.012);
  expect(snapSelectionTime(2.02, [0, 10], 1000, 1000, { rows: [], references: [{ id: 1, time: 2.01234 }] })).toBe(2.012);
});
