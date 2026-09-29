import { describe, expect, it } from "vitest";
import { defaults, makeRow, clampSelection } from "./annotation";
import raw from "../../config/templates/wake-word.json";
import type { Template } from "./contracts";
const template = raw as Template;
describe("annotation editing contract", () => {
  it("validates required fields from the template without hardcoded names", () => {
    const optional = {...template, fields:template.fields.map(f=>({...f,required:false}))};
    for (const key of ["wake_word","speaker_type","acoustic_environment"]) {
      expect(()=>makeRow(template,{...defaults(template),[key]:""},0,1,1,16000)).toThrow();
      expect(makeRow(optional,{...defaults(template),[key]:""},0,1,1,16000)[key]).toBe("");
    }
  });
  it("quantizes once at the source sample rate and preserves extension values", () => {
    const row = makeRow(
      template,
      { ...defaults(template), quiet_voice_low_snr: "", custom: "keep" },
      0.000023,
      0.101,
      1,
      48000,
      "samples",
    );
    expect(row.start_sec).toBe("0.00002");
    expect(row.quiet_voice_low_snr).toBe("");
    expect(row.custom).toBe("keep");
  });
  it("rejects NaN, out-of-range and sub-ms selections", () => {
    for (const [start, end] of [
      [NaN, 1],
      [0, 1.1],
      [0, 0.0005],
      [-1, 0.5],
    ])
      expect(() =>
        makeRow(template, defaults(template), start, end, 1, 48000),
      ).toThrow();
  });
  it("normalizes reverse dragging and clamps to the file", () =>
    expect(clampSelection(4, -1, 3)).toEqual([0, 3]));
  it("keeps legacy timestamp strings when only annotation fields change", () => {
    const row = {
      ...defaults(template),
      start_sec: "0.000000123",
      end_sec: "0.500000001",
      duration_sec: "0.499999878",
      note: "edited",
    };
    expect(
      makeRow(
        template,
        row,
        Number(row.start_sec),
        Number(row.end_sec),
        1,
        48000,
      ),
    ).toEqual(row);
  });
});

it("writes milliseconds by default and derives duration from the rounded endpoints", () => {
  const row = makeRow(template, defaults(template), 0.1004, 0.2016, 1, 48000);
  expect([row.start_sec, row.end_sec, row.duration_sec]).toEqual([
    "0.100",
    "0.202",
    "0.102",
  ]);
});
it("keeps a last-millisecond selection inside fractional file boundaries", () => {
  for (const rate of [8000, 16000, 44100, 48000, 96000, 192000]) {
    const frames = rate + Math.floor(rate * 0.0008);
    const end = frames / rate;
    const start = (frames - Math.ceil(rate / 1000)) / rate;
    for (const mode of ["milliseconds", "samples"] as const) {
      const row = makeRow(
        template,
        defaults(template),
        start,
        end,
        end,
        rate,
        mode,
      );
      expect(Number(row.end_sec)).toBeLessThanOrEqual(end);
      expect(
        Number(row.end_sec) - Number(row.start_sec),
      ).toBeGreaterThanOrEqual(0.001 - 1e-12);
      expect(Number(row.duration_sec)).toBeCloseTo(
        Number(row.end_sec) - Number(row.start_sec),
        9,
      );
      if (mode === "samples")
        expect(Math.round(Number(row.end_sec) * rate)).toBe(frames);
    }
  }
});
it("source precision round-trips common sample rates without offering artificial nanosecond digits", () => {
  for (const rate of [8000, 16000, 44100, 48000, 96000, 192000]) {
    const row = makeRow(
      template,
      defaults(template),
      1 / rate,
      1000 / rate,
      1,
      rate,
      "samples",
    );
    expect(Math.round(Number(row.start_sec) * rate)).toBe(1);
    expect(Math.round(Number(row.end_sec) * rate)).toBe(1000);
    expect(row.start_sec.split(".")[1].length).toBeLessThanOrEqual(6);
  }
});
