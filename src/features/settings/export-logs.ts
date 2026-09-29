import { save } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { errorText, native } from "../../lib/desktop";
import { t } from "../../lib/i18n";
export async function exportLogs(): Promise<{ ok: boolean; message: string }> {
  try {
    if (!native) return { ok: false, message: t("浏览器演示不支持日志导出") };
    const path = await save({
      defaultPath: `AudioLabel-logs-${new Date().toISOString().slice(0, 10)}.log`,
      filters: [{ name: t("运行日志"), extensions: ["log"] }],
    });
    if (!path) return { ok: true, message: "" };
    const result = await invoke<{ files: number; truncated: boolean }>(
      "export_logs",
      { path },
    );
    return {
      ok: true,
      message: result.truncated
        ? t("运行日志已导出（已按大小上限截取最近内容）")
        : t("运行日志已导出"),
    };
  } catch (e) {
    return { ok: false, message: errorText(e) };
  }
}
