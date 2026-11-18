import { displayPath } from "./path-display";
import type { FileItem } from "./contracts";
const canonical = (value: string) => displayPath(value).replace(/\\/g, "/").normalize("NFC");
/** Locale-independent UTF-16 order with ASCII digit runs compared by value.
 * No Intl/ICU, case folding or machine-specific asset IDs participate. */
export function naturalCompare(left: string, right: string): number {
  const a = canonical(left).match(/[0-9]+|[^0-9]+/g) ?? [], b = canonical(right).match(/[0-9]+|[^0-9]+/g) ?? [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (/^[0-9]/.test(a[i]) && /^[0-9]/.test(b[i])) {
      const x = a[i].replace(/^0+/, "") || "0", y = b[i].replace(/^0+/, "") || "0";
      if (x.length !== y.length) return x.length - y.length;
      if (x !== y) return x < y ? -1 : 1;
      return a[i].length - b[i].length;
    }
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}
export const fileOrderKey = (file: FileItem) => file.sortPath ?? canonical(file.path);
export const compareFiles = (a: FileItem, b: FileItem) => naturalCompare(a.name, b.name) || naturalCompare(fileOrderKey(a), fileOrderKey(b));
export function orderFiles(files: FileItem[], sources: string[]): FileItem[] {
  const roots = sources.map(canonical).map(path => path.replace(/\/+$/, ""));
  return files.map(file => {
    const path = canonical(file.path);
    const root = roots.filter(root => path === root || path.startsWith(`${root}/`)).sort((a, b) => b.length - a.length)[0];
    const relative = root && path !== root ? path.slice(root.length + 1) : root ? file.name : path;
    return { ...file, sortPath: file.sortPath ?? (roots.length > 1 && root ? `${root.split("/").at(-1)}/${relative}` : relative) };
  }).sort(compareFiles);
}
