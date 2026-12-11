/** Windows canonical paths keep their extended-length prefix for file I/O.
 * Strip only that prefix for display; never reinterpret Unicode or URL-decode paths. */
export function displayPath(path: string): string {
  if (path.startsWith("\\\\?\\UNC\\")) return `\\\\${path.slice(8)}`;
  if (/^\\\\\?\\[a-z]:\\/i.test(path)) return path.slice(4);
  return path;
}

export function numberedFileName(name: string, ordinal?: number | null) {
  return ordinal ? `#${ordinal} ${name}` : name;
}

export function fileStem(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
