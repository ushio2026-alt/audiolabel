import { isTauri, invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { Template } from "../../lib/contracts";
export async function exportTemplate(value: Template) {
  if (isTauri()) {
    const path = await save({
      defaultPath: `${value.id}.json`,
      filters: [{ name: "JSON 模板", extensions: ["json"] }],
    });
    if (path) await invoke("export_template", { path, value });
  } else {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2) + "\n"], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${value.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
