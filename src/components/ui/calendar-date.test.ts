import { expect, it } from "vitest";
import { calendarDate, calendarValue } from "./calendar-date";

it("keeps local calendar dates intact without UTC conversion", () => {
  for (const value of [
    "2026-09-24",
    "2024-02-29",
    "2026-03-08",
    "2026-11-01",
    "0099-12-31",
  ]) {
    const date = calendarDate(value)!;
    expect(calendarValue(date)).toBe(value);
    expect(date.getHours()).toBe(0);
  }
});
it("rejects impossible dates instead of silently rolling into another month", () => {
  for (const value of [
    "",
    "2025-02-29",
    "2026-04-31",
    "2026-00-10",
    "2026-13-10",
    "2026-09-00",
    "2026-9-24",
    "2026-09-24T00:00:00Z",
  ]) {
    expect(calendarDate(value)).toBeUndefined();
  }
});
