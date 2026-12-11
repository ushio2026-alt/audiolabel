import type { FileItem } from "../../lib/contracts";

/** Navigate the displayed sequence once per file, even when it appears under several marks. */
export function fileNavigation(ordered: FileItem[], displayed: FileItem[]) {
  const positions = new Map<string, number>();
  const files = displayed.filter(file => {
    if (positions.has(file.id)) return false;
    positions.set(file.id, positions.size);
    return true;
  });
  const order = new Map(ordered.map((file, i) => [file.id, i]));
  return (id: string | undefined, direction: -1 | 1) => {
    if (!files.length) return undefined;
    if (!id) return direction === 1 ? files[0] : undefined;
    const position = positions.get(id);
    if (position !== undefined) return files[position + direction];
    // A filter or a save may hide the active file. Continue from its sorted position.
    const pivot = order.get(id);
    if (pivot === undefined) return undefined;
    for (let i = pivot + direction; i >= 0 && i < ordered.length; i += direction) {
      if (positions.has(ordered[i].id)) return ordered[i];
    }
  };
}
export type FileNeighbor = ReturnType<typeof fileNavigation>;
