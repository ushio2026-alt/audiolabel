import { t } from "../../lib/i18n";
import { save } from "@tauri-apps/plugin-dialog";
import { client, native, errorText } from "../../lib/desktop";
import type { FileItem, LabelDocument } from "../../lib/contracts";
/** Owns destination selection, export persistence and browser object URL cleanup. */
export async function exportDocument(
  file: FileItem,
  document: LabelDocument,
): Promise<{ ok: boolean; message: string }> {
  try {
    const name = file.name.replace(/\.wav$/i, "") + ".labels.json";
    if (native) {
      const path = await save({
        defaultPath: name,
        filters: [{ name: t("JSON 标注"), extensions: ["json"] }],
      });
      if (!path) return { ok: true, message: "已取消导出" };
      await client.exportLabels(file.id, document.revision, path);
    } else {
      const url = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              {
                fileName: file.name,
                fields: document.fields,
                rows: document.rows,
              },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      const link = globalThis.document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return { ok: true, message: "标注 JSON 已导出" };
  } catch (e) {
    return { ok: false, message: errorText(e) };
  }
}
