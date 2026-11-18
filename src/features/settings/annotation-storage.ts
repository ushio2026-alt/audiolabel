import type { AppConfig } from "../../lib/contracts";
type Annotation = AppConfig["annotation"];
export function annotationStorage(annotation: Annotation) {
  return {
    format: annotation?.format ?? "txt",
    preserveDirectoryStructure: annotation?.preserveDirectoryStructure,
    directoryDepth: annotation?.directoryDepth ?? 1,
    readLocations: annotation?.readLocations ?? [{ directory: annotation?.directory ?? null, depth: annotation?.directory ? 1 : 0 }],
    saveDirectory: annotation?.readLocations ? annotation.saveDirectory ?? null : annotation?.saveDirectory ?? annotation?.directory ?? null,
  };
}
/** Include legacy mode: a legacy grouped lookup differs from recursive input discovery. */
export function storageIdentity(annotation: Annotation) {
  const storage = annotationStorage(annotation);
  // Layout options do not change I/O when annotations stay beside the audio.
  return JSON.stringify([{ ...storage,
    preserveDirectoryStructure: storage.saveDirectory ? storage.preserveDirectoryStructure : undefined,
    directoryDepth: storage.saveDirectory && storage.preserveDirectoryStructure ? storage.directoryDepth : undefined,
  }, annotation?.readLocations ? null : annotation?.directory ?? null]);
}
