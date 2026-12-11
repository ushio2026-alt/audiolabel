import { expect, it } from "vitest";
import { adjacentAvailable, fileNavigation } from "./file-navigation";
it("follows filtered display order, skips duplicate group entries and respects boundaries", () => {
  const ordered = ["d", "c", "b", "a"].map(id => ({ id, name:id, path:id, sourceId:"test" }));
  const [d,c,b,a] = ordered;
  const neighbor = fileNavigation(ordered, [b, d, b, a]);
  expect(neighbor(b.id, 1)).toBe(d);
  expect(neighbor(d.id, 1)).toBe(a);
  expect(neighbor(a.id, -1)).toBe(d);
  expect(neighbor(b.id, -1)).toBeUndefined();
  expect(neighbor(a.id, 1)).toBeUndefined();
  expect(neighbor(c.id, 1)).toBe(b);
  expect(neighbor(c.id, -1)).toBe(d);
  expect(fileNavigation(ordered, [])(b.id, -1)).toBeUndefined();
});

it("skips consecutive missing files and falls back in reverse display order", async () => {
  const files = ["d", "c", "b", "a"].map(id => ({ id, name: id, path: id, sourceId: "test" }));
  const navigate = (existing: string[]) => adjacentAvailable(files, files[1],
    async ids => ids.find(id => existing.includes(id)) ?? null, () => true);
  expect(await navigate(["a", "d"])).toEqual({ file: files[3], direction: 1 });
  expect(await navigate(["d"])).toEqual({ file: files[0], direction: -1 });
  expect(await navigate([])).toBeUndefined();
});
