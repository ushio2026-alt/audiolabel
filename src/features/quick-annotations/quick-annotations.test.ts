import { expect, it } from "vitest";
import { shortcutError } from "../shortcuts/shortcuts";
import { quickAnnotationError, resolveQuickAnnotation } from "./quick-annotations";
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

it("keeps migrated presets usable in a closed workspace bound to the old revision", () => {
  const migrated = { ...preset, values: { renamed: "hello" }, fieldIdentities: { renamed: "phrase" } };
  expect(quickAnnotationError(migrated, template)).toBeUndefined();
});

it("resolves identities across successive revisions without dropping blank or unknown values", () => {
  const saved = { ...preset, values: { renamed: "", legacy: "untouched" }, fieldIdentities: { renamed: "phrase" } };
  const result = resolveQuickAnnotation(saved, template);
  expect(result).toEqual({ ok: true, preset: { ...saved, values: { phrase: "", legacy: "untouched" }, fieldIdentities: { phrase: "phrase" } } });
  if (!result.ok) throw new Error(result.error);
  const future = { ...template, fields: [{ ...template.fields[0], key: "next", identity: "phrase" }] };
  expect(resolveQuickAnnotation(result.preset, future)).toMatchObject({ ok: true, preset: { values: { next: "", legacy: "untouched" }, fieldIdentities: { next: "phrase" } } });
  expect(saved.values).toEqual({ renamed: "", legacy: "untouched" });
  expect(quickAnnotationError(saved, template)).toBeTruthy();
});
it("rejects identity collisions and never assigns an old value to a reused key", () => {
  const collision = { ...preset, values: { renamed: "one", phrase: "two" }, fieldIdentities: { renamed: "phrase" } };
  expect(resolveQuickAnnotation(collision, template).ok).toBe(false);
  const reused = { ...template, fields: [{ ...template.fields[0], identity: "new-field" }] };
  expect(quickAnnotationError({ ...preset, fieldIdentities: { phrase: "phrase" } }, reused)).toBeTruthy();
});

it("retains removed-field identity until the same field is restored", () => {
  const saved = { ...preset, fieldIdentities: { phrase: "phrase" } };
  const removed = { ...template, fields: [] };
  const unresolved = resolveQuickAnnotation(saved, removed);
  expect(unresolved).toMatchObject({ ok: true, preset: { values: { phrase: "hello" }, fieldIdentities: { phrase: "phrase" } } });
  expect(quickAnnotationError(saved, removed)).toBeTruthy();
  if (!unresolved.ok) throw new Error(unresolved.error);
  expect(quickAnnotationError(unresolved.preset, template)).toBeUndefined();
});

it("drops orphan identity metadata without attaching it to newly added default values", () => {
  const orphan = { ...preset, values: {}, fieldIdentities: { phrase: "removed-identity" } };
  const result = resolveQuickAnnotation(orphan, template);
  expect(result).toEqual({ ok: true, preset: { ...preset, values: {} } });
});
