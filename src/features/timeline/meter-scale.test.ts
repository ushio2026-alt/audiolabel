import { expect, it } from "vitest";
import { meterFraction, meterTicks } from "./meter-scale";
it("maps silence to the floor and known dB levels to their guides", () => {
  expect(meterFraction(0)).toBe(0);
  expect(meterFraction(1)).toBe(1);
  expect(meterFraction(10 ** (-30 / 20))).toBeCloseTo(0.5);
  expect(meterFraction(10)).toBe(1);
  expect(meterFraction(NaN)).toBe(0);
  for (const height of [50, 112, 300, 700]) {
    const ticks = meterTicks(height);
    expect(ticks.at(-1)).toEqual({ label: "−∞", fraction: 1 });
    ticks
      .slice(1, -1)
      .forEach((t) =>
        expect(meterFraction(10 ** (Number(t.label) / 20))).toBeCloseTo(
          1 - t.fraction,
        ),
      );
    ticks
      .slice(1)
      .forEach((t, i) =>
        expect(
          (t.fraction - ticks[i].fraction) * height,
        ).toBeGreaterThanOrEqual(24 - 1e-9),
      );
  }
  expect(meterTicks(700).length).toBeGreaterThan(meterTicks(112).length);
});
