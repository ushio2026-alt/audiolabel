import type {
  Field,
  Row,
  Template,
  TemplateRef,
  TemplateGroup,
  TemplateGroupLayout,
  Widget,
} from "../../lib/contracts";
import validate from "../../lib/generated/template-validator.js";
export const widgets: Record<Field["kind"], Widget[]> = {
  text: ["input", "textarea", "combobox"],
  select: ["select", "radio", "combobox"],
  multiselect: ["checkboxGroup", "multiSelect"],
  boolean: ["checkbox", "switch"],
  tristate: ["tristate", "radio"],
};
export const templateRef = (t: Template): TemplateRef => ({
  id: t.id,
  revision: t.revision ?? 1,
});
export const templateCaption = (template: Template) => `${template.name} · r${template.revision ?? 1}`;
export const templateKey = (t: Template | TemplateRef) => `${t.id}:${t.revision ?? 1}`;
const noteSuggestions = ["唤醒过程中机器运动自噪", "唤醒过程中背景有杂音"];
export function fieldSuggestions(field: Field): string[] {
  return field.suggestions?.length
    ? field.suggestions
    : (field.identity ?? field.key) === "note" ? noteSuggestions : [];
}
/** Retire the old bundled environment placeholder, including copies of that template.
 * This only changes choices; historical rows and custom empty choices are untouched.
 */
export function annotationOptions(f: Field) {
  return (f.options ?? []).filter(
    (o) =>
      !(
        (f.identity ?? f.key) === "acoustic_environment" &&
        f.kind === "select" &&
        o.value === "" &&
        o.label === "未标注"
      ),
  );
}
export const defaultWidget = (f: Field): Widget =>
  f.kind === "text" && f.multiline
    ? "combobox"
    : f.kind === "select"
      ? "radio"
      : widgets[f.kind][0];
export const defaultGroupLayout = {
  mode: "single",
  maxColumns: 2,
  align: "left",
} as const satisfies TemplateGroupLayout;
export function normalizeGroup(
  g: TemplateGroup,
  legacy = false,
): TemplateGroup {
  const paired = g.items.some((i) => i.width === "half");
  const old = g.layout;
  return {
    ...g,
    layout: {
      mode:
        old?.mode === "auto"
          ? "grid"
          : (old?.mode ?? (paired ? "grid" : "single")),
      maxColumns: old?.maxColumns ?? 2,
      align: old?.align ?? "left",
    },
    items: g.items.map(({ width, labelPlacement, ...item }) => ({
      ...item,
      span:
        item.span ??
        (legacy || width ? (width === "half" ? "auto" : "full") : "auto"),
      showLabel: labelPlacement === "hidden" ? false : (item.showLabel ?? true),
      labelPlacement:
        labelPlacement && labelPlacement !== "hidden"
          ? labelPlacement
          : (old?.labelPlacement ?? (item.widget === "textarea" ? "top" : "left")),
      contentAlign: item.contentAlign ?? old?.controlAlign ?? "left",
    })),
  };
}
export function groups(t: Template): TemplateGroup[] {
  if (t.ui)
    return t.ui.groups.map((g) => normalizeGroup(g, t.schemaVersion < 3));
  // Legacy templates retain the original form's rows, paired checkboxes and notes.
  const bucket = (f: Field) =>
    ["boolean", "tristate"].includes(f.kind)
      ? "audio"
      : f.kind === "text" && f.multiline
        ? "notes"
        : "content";
  return [
    { id: "content", label: "标注内容" },
    { id: "audio", label: "声音特征" },
    { id: "notes", label: "补充说明" },
  ]
    .map((g): TemplateGroup => ({
      ...g,
      items: t.fields
        .filter((f) => bucket(f) === g.id)
        .map((f) => ({
          field: f.key,
          widget: defaultWidget(f),
          ...(g.id === "audio" ? { width: "half" as const } : {}),
        })),
    }))
    .filter((g) => g.items.length > 0)
    .map((g) => normalizeGroup(g, true));
}
export function multiValues(value: string): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((v) => typeof v === "string")
      ? parsed
      : [];
  } catch {
    return [];
  }
}
export function fieldError(
  f: Field,
  value: string,
  defaults = false,
): string | undefined {
  if (
    value === "" &&
    (defaults || (!f.required && !(f.kind === "multiselect" && f.minItems))) &&
    ["text", "select", "multiselect", "tristate"].includes(f.kind)
  )
    return;
  if (!defaults && f.required && !value.trim()) return `请填写${f.label}`;
  if (f.kind === "select" && !f.options?.some((o) => o.value === value))
    return `${f.label}：请选择有效选项`;
  if (f.kind === "multiselect") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      return `${f.label}：多选值必须是 JSON 数组`;
    }
    if (
      !Array.isArray(parsed) ||
      !parsed.every(
        (v) => typeof v === "string" && f.options?.some((o) => o.value === v),
      ) ||
      new Set(parsed).size !== parsed.length
    )
      return `${f.label}：多选值无效或重复`;
    if (
      !defaults &&
      parsed.length < Math.max(f.minItems ?? 0, f.required ? 1 : 0)
    )
      return `${f.label}：选择数量不足`;
  }
  if (
    (f.kind === "boolean" && !["yes", "no"].includes(value)) ||
    (f.kind === "tristate" && !["", "yes", "no"].includes(value))
  )
    return `${f.label}：布尔值无效`;
}
/** One import/validation path for the visual editor and JSON. No historical row mutation. */
export function parseTemplate(value: unknown): Template {
  if (new TextEncoder().encode(JSON.stringify(value)).length > 512 * 1024)
    throw new Error("模板超过 512 KiB");
  if (!validate(value))
    throw new Error(
      `模板配置无效：${validate.errors?.map((e) => `${e.instancePath || "/"} ${e.message}`).join("；")}`,
    );
  const t = structuredClone(value) as Template;
  const keys = new Set(["start_sec", "end_sec", "duration_sec"]);
  const identities = new Set<string>();
  for (const f of t.fields) {
    const identity = f.identity ?? f.key;
    if (identities.has(identity)) throw new Error("字段身份重复，请明确重命名来源");
    identities.add(identity);
    if (f.options) f.options = annotationOptions(f);
    if (keys.has(f.key)) throw new Error(`字段 ${f.key} 重复或使用保留名称`);
    keys.add(f.key);
    if (["select", "multiselect"].includes(f.kind) && !f.options?.length)
      throw new Error(`${f.label}：请添加选项`);
    if (
      new Set(f.options?.map((o) => o.value)).size !== (f.options?.length ?? 0)
    )
      throw new Error(`${f.label}：选项值重复`);
    const error = fieldError(f, f.default, true);
    if (error) throw new Error(error);
  }
  const used = new Set<string>(),
    ids = new Set<string>();
  for (const g of groups(t)) {
    if (ids.has(g.id)) throw new Error(`分组 ${g.id} 重复`);
    ids.add(g.id);
    for (const item of g.items) {
      const f = t.fields.find((f) => f.key === item.field);
      if (!f || used.has(item.field))
        throw new Error(`分组字段 ${item.field} 不存在或重复`);
      if (!widgets[f.kind].includes(item.widget))
        throw new Error(`${f.label}：控件与字段类型不兼容`);
      used.add(item.field);
    }
  }
  if (used.size !== t.fields.length)
    throw new Error("所有字段都需要归入一个分组");
  if (
    t.presentation?.primaryField &&
    !t.fields.some(
      (f) =>
        f.key === t.presentation?.primaryField &&
        ["text", "select"].includes(f.kind),
    )
  )
    throw new Error("标签主显示字段必须是文本或单选字段");
  return {
    ...t,
    schemaVersion: t.schemaVersion === 5 || t.fields.some(f=>f.identity) ? 5 : 4,
    revision: t.revision ?? 1,
    ui: { groups: groups(t) },
    presentation: t.presentation ?? {
      primaryField:
        t.fields.find((f) => ["text", "select"].includes(f.kind))?.key ?? "",
    },
  };
}
export function displayField(f: Field | undefined, value: string): string {
  if (f?.kind === "multiselect")
    return (
      multiValues(value)
        .map((v) => f.options?.find((o) => o.value === v)?.label ?? v)
        .join("、") || (value && value !== "[]" ? value : "未标注")
    );
  return f?.options?.find((o) => o.value === value)?.label ?? value;
}
export function labelFor(t: Template, row: Row): string {
  const f = t.fields.find(
    (f) =>
      f.key ===
      (t.presentation?.primaryField ??
        t.fields.find((f) => ["text", "select"].includes(f.kind))?.key),
  );
  return f ? displayField(f, row[f.key] ?? "") : "";
}
/** Warn without scanning or rewriting annotations; callers choose an explicit revision. */
export function templateChanges(before: Template, after: Template): string[] {
  const changes: string[] = [];
  for (const f of before.fields) {
    const next = after.fields.find((n) => n.key === f.key);
    if (!next) changes.push(`移除 ${f.label}：历史列仍保留`);
    else {
      if (next.kind !== f.kind)
        changes.push(`${f.label}：数据类型改变，旧值可能需要处理`);
      if (
        f.options?.some((o) => !next.options?.some((n) => n.value === o.value))
      )
        changes.push(`${f.label}：移除的选项将显示为历史值`);
      if (!f.required && next.required)
        changes.push(`${f.label}：改为必填，编辑旧空值时需填写`);
    }
  }
  for (const f of after.fields)
    if (!before.fields.some((b) => b.key === f.key))
      changes.push(`新增 ${f.label}：不自动补齐旧标注`);
  return changes;
}

export function canonicalMultiValue(value: string): string {
  try {
    const values: unknown = JSON.parse(value);
    return Array.isArray(values) && values.every((v) => typeof v === "string")
      ? JSON.stringify([...new Set(values)].sort())
      : value;
  } catch {
    return value;
  }
}

/** Remove layout grouping without deleting field definitions or their presentation. */
export function removeTemplateGroup(template: Template, id: string): Template {
  const next = structuredClone(template);
  const list = next.ui?.groups;
  const index = list?.findIndex((group) => group.id === id) ?? -1;
  if (!list || index < 0 || list.length < 2) return next;
  const [removed] = list.splice(index, 1);
  const target = list[Math.min(index, list.length - 1)];
  if (index < list.length) target.items.unshift(...removed.items);
  else target.items.push(...removed.items);
  return next;
}

/** Group order and item order are the single source of presentation/file column order. */
export function orderedFields(template: Template): Field[] {
  const byKey = new Map(template.fields.map(field => [field.key, field]));
  return groups(template).flatMap(group => group.items.flatMap(item => {
    const field = byKey.get(item.field);
    return field ? [field] : [];
  }));
}
export function templateHeaders(template: Template): string[] {
  return ["start_sec", "end_sec", "duration_sec", ...orderedFields(template).map(field => field.key)];
}
