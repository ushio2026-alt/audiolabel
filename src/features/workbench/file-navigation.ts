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

/** Prefer the next surviving file in display order, then walk back from the removed row. */
export async function adjacentAvailable(sequence: FileItem[], anchor: FileItem,
  available: (ids: string[]) => Promise<string | null>, current: () => boolean) {
  const pivot = sequence.findIndex(file => file.id === anchor.id);
  if (pivot < 0) return;
  for (const direction of [1, -1] as const) {
    for (let i = pivot + direction; i >= 0 && i < sequence.length && current();) {
      const batch: FileItem[] = [];
      while (i >= 0 && i < sequence.length && batch.length < 128) {
        batch.push(sequence[i]);
        i += direction;
      }
      const id = await available(batch.map(file => file.id));
      if (!current()) return;
      const file = batch.find(file => file.id === id);
      if (file) return { file, direction };
    }
  }
}
