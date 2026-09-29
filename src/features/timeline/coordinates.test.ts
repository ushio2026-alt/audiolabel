import { expect, it } from "vitest";
import {
  timeTicks,
  fractionAt,
  clockText,
  parseTime,
  amplitudeTicks,
} from "./model";
it("keeps ruler/grid on absolute nice ticks after panning and bounds extreme requests", () => {
  const view: [number, number] = [12.15, 14.15];
  const ticks = timeTicks(view, 600);
  expect(ticks.length).toBeLessThan(500);
  expect(ticks.filter((t) => t.major).map((t) => t.time)).toEqual([
    12.5, 13, 13.5, 14,
  ]);
  for (const tick of ticks)
    expect(tick.fraction).toBe(fractionAt(tick.time, view));
  expect(timeTicks([0, 36000], 100, 0.05).length).toBeLessThanOrEqual(500);
  expect(timeTicks([0, 0], 100)).toEqual([]);
});
it("rounds clock carries and accepts time inputs without interpreting invalid drafts", () => {
  expect(clockText(59.9999)).toBe("1:00.000");
  expect(parseTime("1:02.125")).toBe(62.125);
  expect(parseTime("1.25")).toBe(1.25);
  expect(parseTime("1:xx")).toBeNaN();
  expect(
    amplitudeTicks(1, 360).find((t) => t.label === "-6")?.fraction,
  ).toBeCloseTo((1 - 10 ** (-6 / 20)) / 2);
});
