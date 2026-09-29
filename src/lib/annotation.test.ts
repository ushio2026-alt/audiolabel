import { describe, expect, it } from "vitest";
import { defaults, makeRow, clampSelection } from "./annotation";
import raw from "../../config/templates/wake-word.json";
import type { Template } from "./contracts";
const template = raw as Template;
describe("annotation editing contract", () => {
  it("requires word, speaker and environment even for an older template", () => {
    const older = {
      ...template,
      fields: template.fields.map((f) => ({ ...f, required: false })),
    };
    for (const key of ["wake_word", "speaker_type", "acoustic_environment"])
      expect(() =>
        makeRow(older, { ...defaults(template), [key]: " " }, 0, 1, 1, 16000),
      ).toThrow();
  });
  it("quantizes once at the source sample rate and preserves extension values", () => {
    const row = makeRow(
      template,
      { ...defaults(template), quiet_voice_low_snr: "", custom: "keep" },
      0.000023,
      0.101,
      1,
      48000,
    );
    expect(row.start_sec).toBe("0.000020833");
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
