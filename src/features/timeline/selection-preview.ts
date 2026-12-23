import { useSyncExternalStore } from "react";
import type { Range } from "./model";
let preview: Range | null = null;
const listeners = new Set<() => void>();
export function updateSelectionPreview(value: Range | null) {
  if (preview === value) return;
  preview = value;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function useSelectionPreview(enabled = true) {
  return useSyncExternalStore(subscribe, () => enabled ? preview : null);
}
export function useSelectionPreviewActive() {
  return useSyncExternalStore(subscribe, () => preview !== null);
}
