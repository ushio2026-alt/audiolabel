import type { FileItem } from "../../lib/contracts";

import { compareFiles, fileOrderKey } from "../../lib/file-order";
type Layout = { nameWidth: number; ascending: number[]; descending: number[] };

/** Geometry depends on names, not incoming summaries. Keep only the current
 * catalog/font; order uses indices so callers always resolve fresh FileItems. */
export class FileListLayout {
  private names: string[] = [];
  private paths: string[] = [];
  private font?: string;
  private widths = new Map<string, number>();
  private layout: Layout = { nameWidth: 0, ascending: [], descending: [] };

  measure(files: readonly FileItem[], font: string, measureWidth: (name: string) => number): Layout {
    const sameNames = files.length === this.names.length && files.every((file, i) => file.name === this.names[i] && fileOrderKey(file) === this.paths[i]);
    if (sameNames && font === this.font) return this.layout;
    const previous = font === this.font ? this.widths : new Map<string, number>();
    const widths = new Map<string, number>();
    let nameWidth = 0;
    for (const file of files) {
      const width = widths.get(file.name) ?? previous.get(file.name) ?? measureWidth(file.name);
      widths.set(file.name, width);
      nameWidth = Math.max(nameWidth, width);
    }
    let { ascending, descending } = this.layout;
    if (!sameNames) {
      const indices = files.map((_, i) => i);
      ascending = indices.slice().sort((a, b) => compareFiles(files[a], files[b]));
      descending = indices.sort((a, b) => -compareFiles(files[a], files[b]));
      this.names = files.map(file => file.name);
      this.paths = files.map(fileOrderKey);
    }
    this.font = font;
    this.widths = widths;
    return this.layout = { nameWidth, ascending, descending };
  }
}
