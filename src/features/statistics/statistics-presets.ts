import type { StatisticsQuery } from "./statistics-session";
export type StatisticsPreset = {
  id: string;
  name: string;
  query: StatisticsQuery;
};
const key = "audiolabel.statistics.presets.v1";
export function readPresets(templateId?: string): StatisticsPreset[] {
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
  return raw;
}
export function writePresets(presets: StatisticsPreset[], templateId?: string) {
  if (presets.length > 20) throw new Error("最多保存 20 个统计方案");
  localStorage.setItem(
    templateId ? `${key}.${encodeURIComponent(templateId)}` : key,
    JSON.stringify(presets),
  );
}
