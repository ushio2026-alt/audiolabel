import type { ActivityChanges, ActivityRowPreview, Row, Template } from "../../lib/contracts";

/** Browser-demo counterpart of the native bounded summary; never sends row values elsewhere. */
export function previewActivity(before: Row[], after: Row[], template: Template): ActivityChanges {
  const key = (row: Row) => JSON.stringify(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
  const short = (text: string, limit: number) => Array.from(text).slice(0, limit).join("");
  const priority = new Set<string>();
  const preview = (row: Row): ActivityRowPreview => {
    const fields = Object.entries(row).filter(([key]) => !["start_sec", "end_sec", "duration_sec"].includes(key));
    const order = (key: string) => { const i = template.fields.findIndex(field => field.key === key); return i < 0 ? Infinity : i; };
    fields.sort(([a], [b]) => Number(!priority.has(a)) - Number(!priority.has(b)) || order(a) - order(b));
    let truncated = fields.length > 4;
    const values = fields.slice(0, 4).map(([key, value]) => {
      const label = template.fields.find(field => field.key === key)?.label ?? key;
      truncated ||= Array.from(key).length > 64 || Array.from(label).length > 40 || Array.from(value).length > 80;
      return { key: short(key, 64), label: short(label, 40), value: short(value, 80) };
    });
    const start = row.start_sec ?? "", end = row.end_sec ?? "";
    return { start: short(start, 32), end: short(end, 32), fields: values, truncated: truncated || start.length > 32 || end.length > 32 };
  };
  const unmatched = (source: Row[], other: Row[]) => {
    const counts = new Map<string, number>();
    for (const row of other) { const k = key(row); counts.set(k, (counts.get(k) ?? 0) + 1); }
    let count = 0;
    const rows: Row[] = [];
    for (const row of source) {
      const k = key(row), remaining = counts.get(k) ?? 0;
      if (remaining) { counts.set(k, remaining - 1); continue; }
      count++;
      if (rows.length < 3) rows.push(row);
    }
    return { count, rows };
  };
  const removed = unmatched(before, after), added = unmatched(after, before);
  if (removed.count === 1 && added.count === 1) {
    for (const key of new Set([...Object.keys(removed.rows[0]), ...Object.keys(added.rows[0])])) {
      if (removed.rows[0][key] !== added.rows[0][key]) priority.add(key);
    }
  }
  return { before: before.length, after: after.length, removed: {count: removed.count, rows: removed.rows.map(preview)}, added: {count: added.count, rows: added.rows.map(preview)} };
}
