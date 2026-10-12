import type { QuickAnnotation, Template } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { fieldError } from "../templates/template-model";

type Resolution = { ok: true; preset: QuickAnnotation } | { ok: false; error: string };
/** Resolve saved identities against this workspace's revision, retaining unknown values. */
export function resolveQuickAnnotation(preset: QuickAnnotation, template: Template, source: Template = template): Resolution {
  if (preset.templateId !== template.id) return { ok: false, error: t("此快捷标注属于其他模板，请切换模板后使用。") };
  const values = new Map<string, string>();
  const fieldIdentities = new Map<string, string>();
  for (const [key, value] of Object.entries(preset.values)) {
    const previous = source.fields.find(f => f.key === key);
    const identity = preset.fieldIdentities && Object.hasOwn(preset.fieldIdentities, key) ? preset.fieldIdentities[key] : previous ? previous.identity ?? previous.key : undefined;
    const field = identity === undefined ? undefined : template.fields.find(f => (f.identity ?? f.key) === identity);
    const target = field?.key ?? key;
    if (values.has(target)) return { ok: false, error: t("快捷标注的字段已变化，请重新编辑此预设。") };
    values.set(target, value);
    if (field || identity) fieldIdentities.set(target, field ? field.identity ?? field.key : identity!);
  }
  const resolved = { ...preset, values: Object.fromEntries(values) };
  delete resolved.fieldIdentities;
  if (fieldIdentities.size) resolved.fieldIdentities = Object.fromEntries(fieldIdentities);
  return { ok: true, preset: resolved };
}
/** Editing explicitly prepares a repairable draft; persistence still requires Save. */
export function prepareQuickAnnotationEdit(preset: QuickAnnotation, template: Template):
  { ok: true; preset: QuickAnnotation; removed: string[] } | { ok: false; error: string } {
  const result = resolveQuickAnnotation(preset, template);
  if (!result.ok) return result;
  const values = new Map(template.fields.map(field => [field.key, field.default]));
  const identities = new Map(template.fields.map(field => [field.key, field.identity ?? field.key]));
  const removed: string[] = [];
  for (const [key, value] of Object.entries(result.preset.values)) {
    const identity = result.preset.fieldIdentities && Object.hasOwn(result.preset.fieldIdentities, key) ? result.preset.fieldIdentities[key] : undefined;
    if (!identities.has(key) || identity !== identities.get(key)) removed.push(key);
    else values.set(key, value);
  }
  return { ok: true, preset: { ...result.preset, values: Object.fromEntries(values), fieldIdentities: Object.fromEntries(identities) }, removed };
}
/** Validate before using a preset: it never supplies time or unknown columns. */
export function quickAnnotationError(preset: QuickAnnotation, template: Template): string | undefined {
  const result = resolveQuickAnnotation(preset, template);
  if (!result.ok) return result.error;
  for (const [key, value] of Object.entries(result.preset.values)) {
    const field = template.fields.find((f) => f.key === key);
    // An explicitly missing identity cannot silently bind a reused key.
    const identity = result.preset.fieldIdentities && Object.hasOwn(result.preset.fieldIdentities, key) ? result.preset.fieldIdentities[key] : undefined;
    if (!field || (identity !== undefined && identity !== (field.identity ?? field.key))) return t("快捷标注的字段已变化，请重新编辑此预设。");
    const error = fieldError(field, value, true);
    if (error) return t(error);
  }
}
