import { useSyncExternalStore } from "react";
import type { Range } from "./model";
let range: Range = [0, 0];
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export function updateViewport(value: Range) {
  if (range[0] === value[0] && range[1] === value[1]) return;
  range = value;
  listeners.forEach((fn) => fn());
}
export function useViewport() {
  return useSyncExternalStore(subscribe, () => range);
}
