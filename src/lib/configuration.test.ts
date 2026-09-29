import { expect, it } from "vitest";
import validate from "./generated/config-validator.js";
import defaults from "../../config/defaults.json";
it("validates reference capacities, units and optional timeline colors", () => {
  const editor = { references: { maxLines: 2, unit: "milliseconds" }, display: { playheadColor: "#123456", selectionBoundaryColor: "#abcdef", referenceLineColor: null } };
  expect(validate({ ...defaults, editor })).toBe(true);
  for (const maxLines of [0, 21, 2.5]) {
    expect(validate({ ...defaults, editor: { ...editor, references: { maxLines } } })).toBe(false);
  }
  expect(validate({ ...defaults, editor: { references: { unit: "minutes" } } })).toBe(false);
  expect(validate({ ...defaults, editor: { display: { playheadColor: "red" } } })).toBe(false);
});
it("validates defaults and rejects unknown configuration without runtime compilation", () => {
  expect(validate(defaults)).toBe(true);
  expect(validate({ ...defaults, apiKey: "not-allowed" })).toBe(false);
  expect(
    validate({ ...defaults, audio: { maxDecodedMiB: -1, waveformBins: 0 } }),
  ).toBe(false);
});
it("accepts older configs and bounds the persisted annotation check limit", () => {
  const { annotationChecks: _checks, ...legacy } = defaults;
  expect(validate(legacy)).toBe(true);
  for (const maxIssues of [1, 1000, 50000])
    expect(validate({ ...defaults, annotationChecks: { maxIssues } })).toBe(true);
  for (const maxIssues of [0, 50001, 1.5, "2000", null])
    expect(validate({ ...defaults, annotationChecks: { maxIssues } })).toBe(false);
});

it("accepts legacy settings and validates the statistics file budget", () => {
  const { statistics: _statistics, ...legacy } = defaults;
  expect(validate(legacy)).toBe(true);
  for (const maxFiles of [0, 500001, 1.5]) {
    expect(validate({ ...defaults, statistics: { maxFiles } })).toBe(false);
  }
  expect(validate({ ...defaults, statistics: { maxFiles: 60000 } })).toBe(true);
});

it("defaults to four grouping fields and accepts older file-only statistics settings", () => {
  expect(defaults.statistics.maxGroupFields).toBe(4);
  expect(validate({ ...defaults, statistics: { maxFiles: 50000 } })).toBe(true);
  for (const maxGroupFields of [0, 13, 1.5]) {
    expect(
      validate({
        ...defaults,
        statistics: { maxFiles: 50000, maxGroupFields },
      }),
    ).toBe(false);
  }
  expect(
    validate({
      ...defaults,
      statistics: { maxFiles: 50000, maxGroupFields: 12 },
    }),
  ).toBe(true);
});
