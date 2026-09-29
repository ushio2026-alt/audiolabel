import { expect, it } from "vitest";
import { ReferenceLines, referenceGaps, formatReferenceGap } from "./reference-lines";
it("requires placement mode, snaps to source samples and replaces the oldest at capacity", () => {
  const lines = new ReferenceLines();
  expect(lines.place(1, 5, 1000)).toBe(false);
  for (const time of [3, 1, 2.0004]) { lines.arm(); expect(lines.place(time, 5, 1000)).toBe(true); }
  expect(lines.getSnapshot()).toEqual({ armed: false, lines: [{ id: 2, time: 1 }, { id: 3, time: 2 }] });
  lines.arm(); expect(lines.cancel()).toBe(true); expect(lines.cancel()).toBe(false);
  expect(lines.place(4, 5, 1000)).toBe(false);
  lines.arm(); expect(lines.place(NaN, 5, 1000)).toBe(false);
  expect(lines.getSnapshot().lines).toHaveLength(2);
  lines.clear(); expect(lines.getSnapshot()).toEqual({ lines: [], armed: false });
});
it("bounds configured capacity, clips placements and isolates fresh file-view sessions", () => {
  const first = new ReferenceLines(); first.configure(3);
  for (const time of [-10, 0.291, 10]) { first.arm(); first.place(time, 0.29, 100); }
  expect(first.getSnapshot().lines.map((line) => line.time)).toEqual([0, 0.29, 0.29]);
  first.configure(1);
  expect(first.getSnapshot().lines.map((line) => line.id)).toEqual([3]);
  const second = new ReferenceLines();
  expect(second.getSnapshot()).toEqual({ lines: [], armed: false });
  second.configure(1000);
  for (let i = 0; i < 30; i++) { second.arm(); second.place(i, 100, 1000); }
  expect(second.getSnapshot().lines).toHaveLength(20);
  expect(first.getSnapshot().lines).toHaveLength(1);
});
it("measures each edge against its nearest reference, including references outside the viewport and exact ties", () => {
  const lines = [{ id: 1, time: 0.5 }, { id: 2, time: 2.5 }];
  expect(referenceGaps([0.75, 2], lines)).toEqual([
    { edge: "start", time: 0.75, line: lines[0], distance: 0.25 },
    { edge: "end", time: 2, line: lines[1], distance: 0.5 },
  ]);
  expect(referenceGaps([1.5, 2.5], lines).map((gap) => gap.line.id)).toEqual([1, 2]);
  expect(referenceGaps([1, 1], lines)).toEqual([]);
  expect(referenceGaps([1, 2], [])).toEqual([]);
  expect(formatReferenceGap(0.25, "milliseconds", 16000)).toBe("250");
  expect(formatReferenceGap(0.25, "seconds", 16000)).toBe("0.25");
  expect(formatReferenceGap(0.25, "samples", 16000)).toBe("4000");
});
