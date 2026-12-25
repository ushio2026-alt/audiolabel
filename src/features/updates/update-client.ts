import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type { Release, UpdateClient } from "./update-session";

export const automaticUpdates = isTauri();
export const updateClient: UpdateClient = {
  async check(source) {
    if (!isTauri()) throw "browser";
    return invoke<Release | null>("check_app_update", { source });
  },
  async install(source, version, onProgress) {
    if (!isTauri()) throw "browser";
    const progress = new Channel<number>();
    progress.onmessage = onProgress;
    try {
      await invoke("install_app_update", { source, version, progress });
    } finally {
      progress.onmessage = () => {};
    }
  },
};
