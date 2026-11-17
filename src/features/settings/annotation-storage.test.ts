import { expect, it } from "vitest";
import { annotationStorage, storageIdentity } from "./annotation-storage";
it("keeps legacy output while preparing explicit split settings and distinguishes legacy lookup", () => {
  const legacy = { timePrecision: "milliseconds" as const, directory: "/old" };
  const split = { ...legacy, ...annotationStorage(legacy), directory: null };
  expect(split.saveDirectory).toBe("/old");
  expect(split.readLocations).toEqual([{ directory: "/old", depth: 1 }]);
  expect(storageIdentity(legacy)).not.toBe(storageIdentity(split));
  expect(storageIdentity(undefined)).toBe(storageIdentity({ timePrecision: "milliseconds", readLocations: [{ directory: null, depth: 0 }], saveDirectory: null }));
});
