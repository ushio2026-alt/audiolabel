import { expect, it } from "vitest";
import { shortcutError } from "../shortcuts/shortcuts";
import { quickAnnotationError } from "./quick-annotations";
import type { QuickAnnotation, Template } from "../../lib/contracts";
const preset: QuickAnnotation = { id: "p", name: "Phrase", templateId: "t", binding: "Alt+Digit9", values: { phrase: "hello" } };
const template: Template = { id: "t", name: "t", schemaVersion: 1, minimumDurationMs: 1, timePrecision: 3, fields: [{ key: "phrase", label: "Phrase", kind: "text", default: "", required: true }] };
it("checks presets against system commands, reserved bindings and each other including chord prefixes", () => {
  expect(shortcutError({}, [preset])).toBeNull();
  expect(shortcutError({}, [{ ...preset, binding: "KeyB" }])).toBeTruthy();
  expect(shortcutError({}, [preset, { ...preset, id: "q", binding: "Alt+Digit9 KeyZ" }])).toBeTruthy();
  expect(shortcutError({}, [{ ...preset, binding: "invalid" }])).toBeTruthy();
  expect(shortcutError({}, [{ ...preset, values: { end_sec: "4" } }])).toBeTruthy();
  expect(shortcutError({}, [preset, preset])).toBeTruthy();
});
it("permits partial content but rejects stale template fields and invalid enum values", () => {
  expect(quickAnnotationError(preset, template)).toBeUndefined();
  expect(quickAnnotationError({ ...preset, values: {} }, template)).toBeUndefined();
  expect(quickAnnotationError({ ...preset, templateId: "other" }, template)).toBeTruthy();
  expect(quickAnnotationError({ ...preset, values: { removed: "x" } }, template)).toBeTruthy();
  expect(quickAnnotationError(preset, { ...template, fields: [{ ...template.fields[0], kind: "select", options: [{ value: "x", label: "X" }] }] })).toBeTruthy();
});
