import { expect, it } from "vitest";
import {
  defaultTimeDisplay,
  formatTime,
  frequencyAt,
  frequencyTicks,
  spectrumExtent,
} from "./display-model";
import { amplitudeTicks, fractionAt, timeTicks } from "./model";
it("places each FFT center at the waveform time without stretching the viewport", () => {
  const view: [number, number] = [0.90001, 1.10003],
    width = 643.375;
  const first = 0.896,
    step = 0.008,
    columns = 28;
  const extent = spectrumExtent(first, step, columns, view, width);
  for (let i = 0; i < columns; i++)
    expect(extent.x + ((i + 0.5) / columns) * extent.width).toBeCloseTo(
      fractionAt(first + i * step, view) * width,
      10,
    );
  expect(extent.x).toBeLessThan(0);
});
it("uses invertible frequency coordinates and actual dB positions", () => {
  for (const scale of ["linear", "log", "mel"] as const)
    for (const t of frequencyTicks(8000, scale))
      expect(frequencyAt(t.fraction, 8000, scale)).toBeCloseTo(t.value, 6);
  const db = amplitudeTicks(1, 700).find((t) => t.label === "-6")!;
  expect(db.fraction).toBeCloseTo((1 - 10 ** (-6 / 20)) / 2, 10);
  expect(
    timeTicks([127.333, 127.733], 643).every(
      (t) =>
        Math.abs(t.fraction - fractionAt(t.time, [127.333, 127.733])) < 1e-10,
    ),
  ).toBe(true);
});
it("carries rounded time over minute/hour boundaries and supports microseconds", () => {
  expect(
    formatTime(3599.9999996, { format: "clock", precision: "6" }),
  ).toBe("1:00:00.000000");
  expect(formatTime(1.0000625, { format: "seconds", precision: "6" })).toBe(
    "1.000063",
  );
  expect(
    formatTime(0.0010625, { format: "milliseconds", precision: "6" }),
  ).toBe("1.063");
});
it("does not drop a narrow spectral peak between downsampled image rows", async () => {
  const { spectrumRowBins } = await import("./display-model");
  for (const scale of ["linear", "log", "mel"] as const) {
    const ranges = Array.from({ length: 80 }, (_, y) =>
      spectrumRowBins(y, 80, 8192, 16000, scale),
    );
    for (const hz of [100, 997, 2000, 7990]) {
      const bin = Math.round((hz * 8192) / 16000);
      expect(ranges.some(([lo, hi]) => lo <= bin && bin < hi)).toBe(true);
    }
  }
});
it("places linear amplitude labels at equal intervals in short and tall panes", () => {
  for (const height of [60, 100, 300])
    for (const zoom of [0.25, 1, 8]) {
      const ticks = amplitudeTicks(zoom, height, "linear");
      expect(ticks[0].fraction).toBe(0);
      expect(ticks.at(-1)!.fraction).toBe(1);
      for (const tick of ticks)
        expect(Number(tick.label)).toBeCloseTo((1 - 2 * tick.fraction) / zoom);
      const interval = ticks[1].fraction - ticks[0].fraction;
      expect(
        ticks
          .slice(1)
          .every(
            (tick, i) =>
              Math.abs(tick.fraction - ticks[i].fraction - interval) < 1e-8,
          ),
      ).toBe(true);
    }
});
it("adds frequency detail with height and keeps logarithmic labels apart including endpoints", () => {
  for (const scale of ["linear", "log", "mel"] as const) {
    const short = frequencyTicks(8000, scale, 80);
    const tall = frequencyTicks(8000, scale, 640);
    expect(tall.length).toBeGreaterThan(short.length);
    for (const height of [48, 80, 192, 640]) {
      const ticks = frequencyTicks(8000, scale, height);
      expect(ticks[0].fraction).toBeCloseTo(0);
      expect(ticks.at(-1)!.fraction).toBeCloseTo(1);
      for (let i = 1; i < ticks.length; i++)
        expect(
          (ticks[i].fraction - ticks[i - 1].fraction) * height,
        ).toBeGreaterThanOrEqual(23.99);
      expect(new Set(ticks.map((t) => t.label)).size).toBe(ticks.length);
      for (const tick of ticks)
        expect(frequencyAt(tick.fraction, 8000, scale)).toBeCloseTo(tick.value);
    }
  }
});
it("uses taller waveform panes for finer amplitude ticks without label collisions", () => {
  expect(amplitudeTicks(1, 640, "linear").length).toBeGreaterThan(
    amplitudeTicks(1, 192, "linear").length,
  );
  for (const scale of ["linear", "db"] as const)
    for (const height of [48, 80, 192, 640]) {
      const ticks = amplitudeTicks(1, height, scale).sort(
        (a, b) => a.fraction - b.fraction,
      );
      for (let i = 1; i < ticks.length; i++)
        expect(
          (ticks[i].fraction - ticks[i - 1].fraction) * height,
        ).toBeGreaterThanOrEqual(23.99);
    }
});
it("reserves label spacing when a small pane uses an enlarged interface font", () => {
  const ticks = amplitudeTicks(1, 44, "linear", 26);
  expect(ticks).toHaveLength(2);
  expect(frequencyTicks(8000, "linear", 44, 26)).toHaveLength(2);
});
it("keeps frequency labels unique for speech, music and high-rate sources", () => {
  for (const nyquist of [4000, 8000, 11025, 22050, 24000, 96000])
    for (const scale of ["linear", "log", "mel"] as const)
      for (const height of [48, 96, 400, 1200]) {
        const ticks = frequencyTicks(nyquist, scale, height);
        expect(new Set(ticks.map((t) => t.label)).size).toBe(ticks.length);
        for (const tick of ticks)
          expect(frequencyAt(tick.fraction, nyquist, scale)).toBeCloseTo(
            tick.value,
            6,
          );
      }
});

it("defaults the ruler, selection and playback display to seconds", () => { expect(formatTime(61.25, defaultTimeDisplay)).toBe("61.250"); });
