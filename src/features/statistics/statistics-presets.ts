import { dateWindow } from "../../components/ui/date-range";
import type { Template } from "../../lib/contracts";
import type { StatisticsQuery } from "./statistics-session";
export type StatisticsPreset = {
  fieldIdentities?: Record<string, string>;
  unavailableFields?: string[];
  id: string;
  name: string;
  query: StatisticsQuery;
};
const key = "audiolabel.statistics.presets.v1";
export function readPresets(templateId?: string, template?: Template): StatisticsPreset[] {
  const scopedKey = templateId
    ? `${key}.${encodeURIComponent(templateId)}`
    : key;
  const raw: unknown = JSON.parse(
    localStorage.getItem(scopedKey) ??
      (templateId === "wake-word" ? localStorage.getItem(key) : null) ??
      "[]",
  );
  if (!Array.isArray(raw) || raw.length > 20)
    throw new Error("统计方案配置无效，原配置已保留");
  for (const p of raw) {
    if (
      !p ||
      typeof p.id !== "string" ||
      typeof p.name !== "string" ||
      p.name.length > 80 ||
      !p.query ||
      !Array.isArray(p.query.fields) ||
      p.query.fields.length < 1 ||
      p.query.fields.length > 12 ||
      new Set(p.query.fields).size !== p.query.fields.length ||
      !p.query.fields.every(
        (f: unknown) =>
          typeof f === "string" && f.length > 0 && f.length <= 256,
      ) ||
      !Array.isArray(p.query.conditions) ||
      p.query.conditions.length > 12 ||
      !p.query.conditions.every(
        (c: unknown) =>
          c &&
          typeof c === "object" &&
          "field" in c &&
          typeof c.field === "string" &&
          (!("operator" in c) ||
            c.operator === undefined ||
            ["containsAny", "containsAll", "setEquals"].includes(
              String(c.operator),
            )) &&
          "value" in c &&
          (c.value === null ||
            (typeof c.value === "string" && c.value.length <= 8000)),
      )
    )
      throw new Error("统计方案配置无效，原配置已保留");
  }
  for (const p of raw) {
    if (p.query.dates && !dateWindow(p.query.dates)) throw new Error("统计方案日期范围无效，原配置已保留");
    if (p.fieldIdentities !== undefined && (
      !p.fieldIdentities || typeof p.fieldIdentities !== "object" ||
      Array.isArray(p.fieldIdentities) || Object.keys(p.fieldIdentities).length > 256 ||
      !Object.values(p.fieldIdentities).every(id => typeof id === "string" && id.length > 0 && id.length <= 80)
    )) throw new Error("统计方案配置无效，原配置已保留");
  }
  return template ? raw.map(p => resolvePreset(p, template)) : raw;
}

/** Resolve by identity. An explicit missing identity must never fall back to a reused key. */
export function resolvePreset(preset: StatisticsPreset, template: Template): StatisticsPreset {
  const keys = new Map(template.fields.map(f => [f.identity ?? f.key, f.key]));
  const fields = [...new Set([...preset.query.fields, ...preset.query.conditions.map(c => c.field)])];
  const unavailableFields = fields.filter(key => {
    const identity = savedIdentity(preset, key);
    return identity !== undefined && !keys.has(identity);
  });
  const { unavailableFields: _oldStatus, ...saved } = preset;
  // Keep the entire draft intact on failure, including its identity map.
  if (unavailableFields.length) return { ...saved, unavailableFields };
  const resolve = (key: string) => keys.get(savedIdentity(preset, key) ?? key) ?? key;
  const resolved = fields.map(resolve);
  if (new Set(resolved).size !== resolved.length) return { ...saved, unavailableFields: fields };
  return {
    ...saved,
    fieldIdentities: Object.fromEntries(fields.flatMap(key => {
      const identity = savedIdentity(preset, key);
      return identity === undefined ? [] : [[resolve(key), identity]];
    })),
    query: {...preset.query, ...(preset.query.dates ? { dateRange: dateWindow(preset.query.dates) } : {}), fields: preset.query.fields.map(resolve), conditions: preset.query.conditions.map(c => ({...c, field: resolve(c.field)}))},
  };
}

/** Capture newly selected fields while retaining the identity of existing selections. */
export function bindPreset(preset: StatisticsPreset, template: Template): StatisticsPreset {
  const fields = [...new Set([...preset.query.fields, ...preset.query.conditions.map(c => c.field)])];
  const { unavailableFields: _status, ...saved } = preset;
  return {...saved, fieldIdentities: Object.fromEntries(fields.flatMap(key => {
    const field = template.fields.find(f => f.key === key);
    const identity = savedIdentity(preset, key) ?? (field && (field.identity ?? field.key));
    return identity === undefined ? [] : [[key, identity]];
  }))};
}

export function writePresets(presets: StatisticsPreset[], templateId?: string, template?: Template) {
  if (presets.length > 20) throw new Error("最多保存 20 个统计方案");
  localStorage.setItem(
    templateId ? `${key}.${encodeURIComponent(templateId)}` : key,
    JSON.stringify(template ? presets.map(p => bindPreset(p, template)) : presets),
  );
}

function savedIdentity(preset: StatisticsPreset, key: string): string | undefined {
  return preset.fieldIdentities && Object.hasOwn(preset.fieldIdentities, key)
    ? preset.fieldIdentities[key] : undefined;
}
