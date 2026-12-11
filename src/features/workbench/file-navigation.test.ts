import { expect, it } from "vitest";
import { fileNavigation } from "./file-navigation";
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
