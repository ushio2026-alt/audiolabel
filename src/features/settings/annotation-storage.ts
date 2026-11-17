import type { AppConfig } from "../../lib/contracts";
type Annotation = AppConfig["annotation"];
export function annotationStorage(annotation: Annotation) {
  return {
    format: annotation?.format ?? "txt",
    readLocations: annotation?.readLocations ?? [{ directory: annotation?.directory ?? null, depth: annotation?.directory ? 1 : 0 }],
    saveDirectory: annotation?.readLocations ? annotation.saveDirectory ?? null : annotation?.saveDirectory ?? annotation?.directory ?? null,
  };
}
/** Include legacy mode: a legacy grouped lookup differs from recursive input discovery. */
export function storageIdentity(annotation: Annotation) {
  return JSON.stringify([annotationStorage(annotation), annotation?.readLocations ? null : annotation?.directory ?? null]);
}
