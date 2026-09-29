import type { StatisticsGroup } from "./statistics-session";
export type ChartMode = "pie" | "donut" | "column";
export type DisplayMode = "table" | ChartMode;
export type ChartMetric = "rows" | "files";
export type ChartEntry = {
  key: string;
  group?: StatisticsGroup;
  value: number;
  share: number;
  otherGroups: number;
  color: number;
};
/** Percentages always use the complete result, never a page. File counts are
 * group memberships (the same file may belong to several groups), not unique files. */
export function chartData(
  groups: readonly StatisticsGroup[],
  metric: ChartMetric,
  mode: ChartMode,
) {
  const ordered = groups
    .map((group) => ({
      group,
      value: metric === "rows" ? group.rows : group.fileIds.length,
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = ordered.reduce((sum, item) => sum + item.value, 0);
  const count = mode === "column" || ordered.length <= 12 ? 12 : 11;
  const entries: ChartEntry[] = ordered
    .slice(0, count)
    .map(({ group, value }, index) => {
      const key = JSON.stringify(group.values);
      return {
        key,
        group,
        value,
        share: value / total,
        otherGroups: 0,
        color: index === 10 ? 11 : index === 11 ? 10 : index,
      };
    });
  const remainder = ordered.slice(count);
  if (mode !== "column" && remainder.length) {
    const value = remainder.reduce((sum, item) => sum + item.value, 0);
    entries.push({
      key: "other",
      value,
      share: value / total,
      otherGroups: remainder.length,
      color: 10,
    });
  }
  return { entries, total, omitted: mode === "column" ? remainder.length : 0 };
}
export function sectorPath(start: number, end: number, inner: number) {
  const point = (angle: number, radius: number) =>
    `${120 + Math.cos(angle) * radius},${120 + Math.sin(angle) * radius}`;
  if (end - start >= Math.PI * 2 - 1e-8) {
    const circle = (r: number) =>
      `M ${120 - r},120 a ${r},${r} 0 1,0 ${2 * r},0 a ${r},${r} 0 1,0 ${-2 * r},0 Z`;
    return circle(100) + (inner ? ` ${circle(inner)}` : "");
  }
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${point(start, 100)} A 100,100 0 ${large},1 ${point(end, 100)} ${inner ? `L ${point(end, inner)} A ${inner},${inner} 0 ${large},0 ${point(start, inner)}` : "L 120,120"} Z`;
}
