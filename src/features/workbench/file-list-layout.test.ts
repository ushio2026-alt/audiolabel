import { expect, it, vi } from "vitest";
import type { FileItem } from "../../lib/contracts";
import { FileListLayout } from "./file-list-layout";

const files = (...names: string[]): FileItem[] => names.map((name, i) => ({ id: String(i), name, path: `/${i}.wav`, sourceId: "local" }));

it("reuses geometry and numeric order across fresh summaries and sort direction changes", () => {
  const cache = new FileListLayout(), measure = vi.fn((name: string) => name.length * 8);
  const catalog = files("10.wav", "2.wav", "2.wav");
  const first = cache.measure(catalog, "12px sans-serif", measure);
  expect(first.ascending).toEqual([1, 2, 0]);
  expect(first.descending).toEqual([0, 2, 1]);
  expect(measure).toHaveBeenCalledTimes(2);
  const updated = catalog.map(file => ({ ...file, summary: { rows: 1, duration: 3, error: null } }));
  expect(cache.measure(updated, "12px sans-serif", measure)).toBe(first);
  expect(measure).toHaveBeenCalledTimes(2);
});

it("measures new names, removes stale widths and refreshes order when the catalog changes", () => {
  const cache = new FileListLayout(), measure = vi.fn((name: string) => name.length * 8);
  cache.measure(files("very-long-name.wav", "2.wav"), "font", measure);
  measure.mockClear();
  const next = cache.measure(files("2.wav", "1.wav"), "font", measure);
  expect(measure).toHaveBeenCalledExactlyOnceWith("1.wav");
  expect(next.nameWidth).toBe(40);
  expect(next.ascending).toEqual([1, 0]);
  expect(cache.measure([], "font", measure)).toEqual({ nameWidth: 0, ascending: [], descending: [] });
  measure.mockClear();
  cache.measure(files("2.wav"), "font", measure);
  expect(measure).toHaveBeenCalledExactlyOnceWith("2.wav");
});

it("remeasures after font changes while preserving the name order", () => {
  const cache = new FileListLayout(), catalog = files("10.wav", "2.wav");
  const initial = cache.measure(catalog, "small", name => name.length * 8);
  const larger = vi.fn((name: string) => name.length * 12);
  const next = cache.measure(catalog, "large", larger);
  expect(larger).toHaveBeenCalledTimes(2);
  expect(next.nameWidth).toBe(72);
  expect(next.ascending).toBe(initial.ascending);
  expect(next.descending).toBe(initial.descending);
});

it("orders duplicate names deterministically regardless of discovery order or cached paths", () => {
  const first = [
    { ...files("same.wav")[0], id: "b", path: "/root/b/same.wav" },
    { ...files("same.wav")[0], id: "a", path: "/root/a/same.wav" },
  ];
  const cache = new FileListLayout();
  expect(cache.measure(first, "font", () => 1).ascending.map(i => first[i].id)).toEqual(["a", "b"]);
  const reversed = [...first].reverse();
  expect(cache.measure(reversed, "font", () => 1).ascending.map(i => reversed[i].id)).toEqual(["a", "b"]);
});
