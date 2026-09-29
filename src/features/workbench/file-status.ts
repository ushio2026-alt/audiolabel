import type { FileItem } from "../../lib/contracts";
export type FileStatus = "annotated" | "skipped" | "pending" | "invalid";
export const statusLabels: Record<FileStatus, string> = {
  annotated: "已标注",
  skipped: "跳过",
  pending: "待标注",
  invalid: "异常",
};
/** Full import order defines progress. Filtering/sorting never changes a file's status. */
export function fileStatuses(
  files: FileItem[],
  counts: Record<string, number>,
  errors: Record<string, string | undefined>,
) {
  let last = -1;
  files.forEach((f, i) => {
    if (!errors[f.id] && (counts[f.id] ?? 0) > 0) last = i;
  });
  return Object.fromEntries(
    files.map((f, i) => [
      f.id,
      errors[f.id]
        ? "invalid"
        : (counts[f.id] ?? 0) > 0
          ? "annotated"
          : i < last
            ? "skipped"
            : "pending",
    ]),
  ) as Record<string, FileStatus>;
}

export const statusEmoji: Record<FileStatus, string> = {
  annotated: "✅",
  skipped: "⏭️",
  pending: "🕓",
  invalid: "⚠️",
};
