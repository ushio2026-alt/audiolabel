import { useSyncExternalStore } from "react";
import type { Range } from "./model";
let preview: Range | null = null;
const listeners = new Set<() => void>();
export function updateSelectionPreview(value: Range | null) {
  if (preview === value) return;
  preview = value;
  listeners.forEach((fn) => fn());
}
export function useSelectionPreview() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => preview,
  );
}
