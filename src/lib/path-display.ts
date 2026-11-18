/** Windows canonical paths keep their extended-length prefix for file I/O.
 * Strip only that prefix for display; never reinterpret Unicode or URL-decode paths. */
export function displayPath(path: string): string {
  if (path.startsWith("\\\\?\\UNC\\")) return `\\\\${path.slice(8)}`;
  if (/^\\\\\?\\[a-z]:\\/i.test(path)) return path.slice(4);
  return path;
}
