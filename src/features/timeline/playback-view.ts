import { useSyncExternalStore } from "react";
// Progress subscribers are local status/transport views; never the whole workbench.
let state = {
  position: 0,
  playing: false,
  speed: 1,
  muted: false,
  loop: false,
};
const listeners = new Set<() => void>();
export function updatePlaybackView(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
export function usePlaybackView() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}
