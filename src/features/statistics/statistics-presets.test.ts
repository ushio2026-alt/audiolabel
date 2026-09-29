import { afterEach, expect, it, vi } from "vitest";
import { readPresets, writePresets } from "./statistics-presets";
afterEach(() => vi.unstubAllGlobals());
it("round-trips four and larger grouping presets independently of a lower current setting", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  });
  const presets = [4, 12].map((n) => ({
    id: String(n),
    name: `${n} fields`,
    query: {
      fields: Array.from({ length: n }, (_, i) => `field${i}`),
      conditions: [],
    },
  }));
  writePresets(presets);
  expect(readPresets()).toEqual(presets);
  values.set(
    "audiolabel.statistics.presets.v1",
    JSON.stringify([
      {
        ...presets[0],
        query: { ...presets[0].query, fields: Array(13).fill("bad") },
      },
    ]),
  );
  expect(() => readPresets()).toThrow("原配置已保留");
});
