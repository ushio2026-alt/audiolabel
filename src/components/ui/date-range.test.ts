import { expect, it } from "vitest";
import { dateWindow, matchesDate } from "./date-range";
it("includes both local calendar days, excludes the following midnight and missing labels", () => {
  const range = { from: "2026-11-17", to: "2026-11-18" }, bounds = dateWindow(range)!;
  expect(bounds.startMs).toBe(new Date(2026, 10, 17).getTime());
  expect(bounds.endMs).toBe(new Date(2026, 10, 19).getTime());
  expect(matchesDate(bounds.startMs, range)).toBe(true);
  expect(matchesDate(bounds.endMs - 1, range)).toBe(true);
  expect(matchesDate(bounds.endMs, range)).toBe(false);
  expect(matchesDate(undefined, range)).toBe(false);
  expect(matchesDate(null)).toBe(true);
  expect(dateWindow({ from: "2026-11-18", to: "2026-11-17" })).toBeUndefined();
});
