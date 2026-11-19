import { expect, it } from "vitest";
import validate from "./generated/config-validator.js";
import defaults from "../../config/defaults.json";
it("validates optional viewport preferences without rejecting legacy configurations", () => {
  expect(validate({ ...defaults, editor: {} })).toBe(true);
  for (const playheadFocus of ["start", "center", "end"]) {
    expect(validate({ ...defaults, editor: { viewport: { playheadFocus, selectionPadding: 0.25, wheelZoom: "modifier" } } })).toBe(true);
  }
  for (const viewport of [{ selectionPadding: -1 }, { selectionPadding: 3601 }, { selectionPadding: "1" }, { playheadFocus: "unknown" }, { wheelZoom: true }, { analysisDelayMs: -1 }, { analysisDelayMs: 1001 }, { analysisDelayMs: 0.5 }]) {
    expect(validate({ ...defaults, editor: { viewport } })).toBe(false);
  }
});
it("accepts both quick save modes and legacy omission, but rejects unsupported modes", () => {
  expect(defaults.annotation.quickSaveMode).toBe("direct");
  const { quickSaveMode: _mode, ...legacy } = defaults.annotation;
  expect(validate({ ...defaults, annotation: legacy })).toBe(true);
  for (const quickSaveMode of ["direct", "confirm"]) expect(validate({ ...defaults, annotation: { ...legacy, quickSaveMode } })).toBe(true);
  for (const quickSaveMode of ["auto", false, null]) expect(validate({ ...defaults, annotation: { ...legacy, quickSaveMode } })).toBe(false);
});
it("keeps legacy icon sizing optional and rejects unsafe or fractional persisted sizes", () => {
  expect(validate(defaults)).toBe(true);
  for (const fileStatusIconSize of [12, 16, 24]) expect(validate({ ...defaults, fileStatusIconSize })).toBe(true);
  for (const fileStatusIconSize of [0, 11, 25, 16.5, null, "24"]) expect(validate({ ...defaults, fileStatusIconSize })).toBe(false);
});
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

it("bounds status icons to four known states and cropped 128px PNG data", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAABaElEQVR4nO3OMREAAAgAIfuX1hgM/lGAmc1rPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg/E4oFYPBCLB2LxQCweiMUDsXggFg+EOpMRh3LDgw/hAAAAAElFTkSuQmCC";
  expect(validate({ ...defaults, fileStatusIcons: { pending: png } })).toBe(true);
  expect(validate({ ...defaults, fileStatusIcons: {} })).toBe(true);
  for (const fileStatusIcons of [{ other: png }, { pending: "https://example.com/icon.png" }, { pending: "data:image/svg+xml;base64,PHN2Zz4=" }, { pending: png + "A".repeat(100000) }])
    expect(validate({ ...defaults, fileStatusIcons })).toBe(false);
});

it("accepts the ruler-selection preference and legacy omission, rejecting non-booleans", () => {
  expect(defaults.editor.rulerSelection).toBe(true);
  expect(validate({ ...defaults, editor: {} })).toBe(true);
  for (const rulerSelection of [true, false]) expect(validate({ ...defaults, editor: { rulerSelection } })).toBe(true);
  for (const rulerSelection of ["false", 0, null]) expect(validate({ ...defaults, editor: { rulerSelection } })).toBe(false);
});

it("validates annotation channels and independent divider styles while accepting legacy omissions", () => {
  const { selectionChannel: _channel, ...legacy } = defaults.annotation;
  expect(validate({ ...defaults, annotation: legacy })).toBe(true);
  for (const selectionChannel of [1, 32]) expect(validate({ ...defaults, annotation: { ...legacy, selectionChannel } })).toBe(true);
  for (const selectionChannel of [0, 33, 1.5, null, "2"]) expect(validate({ ...defaults, annotation: { ...legacy, selectionChannel } })).toBe(false);
  expect(validate({ ...defaults, editor: { display: { channelDividerColor: "#aabbcc", viewDividerColor: null, channelDividerWidth: 6, viewDividerWidth: 1 } } })).toBe(true);
  for (const key of ["channelDividerWidth", "viewDividerWidth"]) {
    for (const value of [0, 7, 1.5, null]) expect(validate({ ...defaults, editor: { display: { [key]: value } } })).toBe(false);
  }
  for (const key of ["channelDividerColor", "viewDividerColor"]) expect(validate({ ...defaults, editor: { display: { [key]: "red" } } })).toBe(false);
});

it("preserves known performance preferences from other builds without accepting arbitrary extensions", () => {
  for (const performance of [{}, { catalogConcurrency: 8, checkConcurrency: 4, repairPreflightConcurrency: 2 }]) {
    const config = { ...defaults, performance };
    expect(validate(config)).toBe(true);
    expect(config.performance).toEqual(performance);
  }
  for (const performance of [null, [], { catalogConcurrency: 0 }, { checkConcurrency: 1.5 }, { unknown: 1 }]) {
    expect(validate({ ...defaults, performance })).toBe(false);
  }
});
it("validates bounded analysis caches and ordered annotation locations while accepting legacy settings", () => {
  for (const maxAnalysisMiB of [16, 128, 1024]) expect(validate({ ...defaults, audio: { ...defaults.audio, maxAnalysisMiB } })).toBe(true);
  for (const maxAnalysisMiB of [0, 1025, 16.5]) expect(validate({ ...defaults, audio: { ...defaults.audio, maxAnalysisMiB } })).toBe(false);
  expect(validate({ ...defaults, annotation: { timePrecision: "milliseconds", directory: "/legacy" } })).toBe(true);
  for (const readLocations of [[], [{ directory: null, depth: -1 }], [{ directory: "/a", depth: 17 }], [{ directory: "/a", depth: 1.5 }], Array(9).fill({ directory: null, depth: 0 })]) {
    expect(validate({ ...defaults, annotation: { ...defaults.annotation, readLocations } })).toBe(false);
  }
  expect(validate({ ...defaults, annotation: { ...defaults.annotation, readLocations: [{ directory: "/first", depth: 2 }, { directory: null, depth: 0 }], saveDirectory: "/output" } })).toBe(true);
});
it("accepts auto or bounded explicit FFT workers and rejects unsafe persisted concurrency", () => {
  for (const analysisThreads of [0,1,4,16]) expect(validate({ ...defaults, audio: { ...defaults.audio, analysisThreads } })).toBe(true);
  for (const analysisThreads of [-1,17,1.5,"4"]) expect(validate({ ...defaults, audio: { ...defaults.audio, analysisThreads } })).toBe(false);
});

it("validates export copy concurrency without requiring a new field in existing preferences", () => {
  for (const concurrency of [1, 4, 8]) expect(validate({ ...defaults, annotationExport: { concurrency } })).toBe(true);
  expect(validate({ ...defaults, annotationExport: { directoryDepth: 1 } })).toBe(true);
  for (const concurrency of [0, 9, 1.5, null, "4"]) expect(validate({ ...defaults, annotationExport: { concurrency } })).toBe(false);
});
