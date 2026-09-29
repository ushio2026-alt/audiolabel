import { describe, expect, it } from "vitest";
import { chartData, sectorPath } from "./chart-model";
import type { StatisticsGroup } from "./statistics-session";
const group = (
  name: string,
  rows: number,
  fileIds = ["shared"],
): StatisticsGroup => ({ values: [name], rows, fileIds });
describe("statistics chart data", () => {
  it("uses every group in proportions and combines the tail without inventing a filter", () => {
    const groups = Array.from({ length: 60 }, (_, i) =>
      group(`group ${i}`, i + 1),
    );
    const data = chartData(groups, "rows", "pie");
    expect(data.entries).toHaveLength(12);
    expect(data.total).toBe(1830);
    expect(data.entries.reduce((sum, e) => sum + e.value, 0)).toBe(1830);
    expect(data.entries.reduce((sum, e) => sum + e.share, 0)).toBeCloseTo(1);
    expect(data.entries[0].group).toBe(groups[59]);
    expect(data.entries.at(-1)).toMatchObject({ otherGroups: 49, value: 1225 });
    expect(data.entries.at(-1)?.group).toBeUndefined();
    expect(new Set(data.entries.map((e) => e.color)).size).toBe(12);
  });
  it("counts file memberships rather than pretending groups are disjoint files", () => {
    const data = chartData(
      [group("a", 4), group("b", 8, ["shared", "another"])],
      "files",
      "donut",
    );
    expect(data.total).toBe(3);
    expect(data.entries[0].share).toBeCloseTo(2 / 3);
    expect(data.entries[0].group?.values).toEqual(["b"]);
  });
  it("bounds columns while retaining the full denominator", () => {
    const data = chartData(
      Array.from({ length: 5000 }, (_, i) => group(`${i}`, 1)),
      "rows",
      "column",
    );
    expect(data.entries).toHaveLength(12);
    expect(data.omitted).toBe(4988);
    expect(data.entries[0].share).toBe(1 / 5000);
  });
  it("has no fabricated slice for empty data and draws a full circle for one group", () => {
    expect(chartData([group("zero", 0, [])], "rows", "pie")).toEqual({
      entries: [],
      total: 0,
      omitted: 0,
    });
    const data = chartData([group("only", 2)], "rows", "donut");
    expect(data.entries[0].share).toBe(1);
    expect(sectorPath(0, Math.PI * 2, 56)).not.toMatch(/NaN|Infinity/);
    expect(sectorPath(0, Math.PI * 2, 56).match(/a /g)).toHaveLength(4);
  });
});
