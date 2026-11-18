import { useSyncExternalStore } from "react";
import { english } from "./en";
export type Locale = "zh-CN" | "en";
const listeners = new Set<() => void>();
let locale: Locale = "zh-CN";
try {
  if (
    typeof window !== "undefined" &&
    window.localStorage.getItem("audiolabel.locale") === "en"
  )
    locale = "en";
} catch {
  /* Storage is optional in restricted WebViews. */
}
if (typeof document !== "undefined") document.documentElement.lang = locale;
export const getLocale = () => locale;
export function setLocale(next: Locale) {
  if (next !== "en" && next !== "zh-CN") return;
  locale = next;
  try {
    if (typeof window !== "undefined")
      window.localStorage.setItem("audiolabel.locale", next);
  } catch {
    /* Keep the session preference. */
  }
  if (typeof document !== "undefined") document.documentElement.lang = next;
  listeners.forEach((fn) => fn());
}
export function useLocale() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getLocale,
    getLocale,
  );
}
export function translate(
  message: string,
  language: Locale,
  values: unknown[] = [],
): string {
  let translated = message;
  if (language === "en") {
    translated = english[message] ?? message;
    if (!english[message]) {
      const rules: [RegExp, (parts: RegExpMatchArray) => string][] = [
        [/^(配置文件无效，原文件已保留，本次使用默认配置)；(.+)$/, m => `${translate(m[1], language)} ${translate(m[2], language)}`],
        [/^导出存在同名目标：(.+)；请增加导出目录层级$/, m => `Export target collision: ${m[1]}. Keep more parent-folder levels.`],
        [/^当前选择 (\d+) 个分组字段，允许 1–(\d+) 个；请调整分组字段或设置中的分组字段上限$/, (m) => `${m[1]} grouping fields selected; 1–${m[2]} allowed. Adjust the grouping fields or the grouping field limit in Settings.`],
        [
          /^统计范围包含 (\d+) 个文件，超过设置上限 (\d+)；请在设置中调整统计文件上限或缩小范围$/,
          (m) =>
            `The scope contains ${m[1]} files, exceeding the configured limit of ${m[2]}. Change the statistics file limit in Settings or narrow the scope.`,
        ],
        [
          /^选区至少 (.+)ms，且必须在音频范围内$/,
          (m) =>
            `Selection must be at least ${m[1]} ms and within the audio range.`,
        ],
        [/^请填写(.+)$/, (m) => `Enter ${translate(m[1], language)}.`],
        [
          /^请选择有效的(.+)$/,
          (m) => `Select a valid ${translate(m[1], language)}.`,
        ],
        [
          /^请检查(?:字段：)?(.+)$/,
          (m) => `Check ${translate(m[1], language)}.`,
        ],
        [
          /^配置不符合 schema：(.+)$/,
          (m) => `Settings do not match the schema: ${m[1]}`,
        ],
        [/^修改标注 (\d+)$/, (m) => `Edit annotation ${m[1]}`],
        [/^删除标注 (\d+)$/, (m) => `Delete annotation ${m[1]}`],
        [/^(.+)已保存$/, (m) => `${translate(m[1], language)} saved`],
      ];
      for (const [pattern, format] of rules) {
        const match = message.match(pattern);
        if (match) {
          translated = format(match);
          break;
        }
      }
      if (translated === message && message.includes("；"))
        translated = message
          .split("；")
          .map((part) => translate(part, language))
          .join("; ");
    }
  }
  return translated.replace(/\{(\d+)\}/g, (match, index) =>
    index in values ? String(values[index]) : match,
  );
}

export const t = (message: string, values?: unknown[]) =>
  translate(message, locale, values);
