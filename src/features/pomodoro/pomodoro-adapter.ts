import { invoke, isTauri } from "@tauri-apps/api/core";
import type { FocusRecord, FocusStorage } from "./pomodoro-session";
const preview = new Map<string, FocusRecord>();
export const focusStorage: FocusStorage = isTauri()
  ? {
      load: () => invoke("load_focus_records"),
      save: (record) => invoke("save_focus_record", { record }),
    }
  : {
      load: async () =>
        [...preview.values()].sort((a, b) => b.startedAt - a.startedAt),
      save: async (record) => {
        preview.set(record.id, structuredClone(record));
        if (preview.size > 100) preview.delete(preview.keys().next().value!);
      },
    };
