import { invoke, isTauri } from "@tauri-apps/api/core";
import type { FileItem } from "../../lib/contracts";

export type FileMark = { id: string; name: string; icon: string };
export type FileMarks = { definitions: FileMark[]; assignments: Record<string, string[]> };
export type MarkChange =
  | { kind: "create"; name: string; icon: string; fileId?: string }
  | { kind: "edit"; id: string; name: string; icon: string }
  | { kind: "delete"; id: string }
  | { kind: "assign"; id: string; fileId: string; selected: boolean };
export const emptyMarks: FileMarks = { definitions: [], assignments: {} };

// The demo has no native asset catalog. Keep its local marks separate from desktop data.
let demoMarks = emptyMarks;
export async function workspaceMarks(workspace: string, change?: MarkChange): Promise<FileMarks> {
  if (isTauri()) return invoke("file_marks", { workspace, change });
  if (!change) return demoMarks;
  const marks = structuredClone(demoMarks);
  if (change.kind === "delete") {
    marks.definitions = marks.definitions.filter(mark => mark.id !== change.id);
    for (const [file, ids] of Object.entries(marks.assignments)) marks.assignments[file] = ids.filter(id => id !== change.id);
  } else if (change.kind === "assign") {
    const ids = new Set(marks.assignments[change.fileId]);
    if (change.selected) ids.add(change.id); else ids.delete(change.id);
    marks.assignments[change.fileId] = [...ids];
  } else {
    const name = change.name.trim();
    if (!name || [...name].length > 64) throw new Error("请选择有效图标并输入 1–64 个字符的标记名称");
    if (marks.definitions.some(mark => mark.name.toLowerCase() === name.toLowerCase() && (change.kind === "create" || mark.id !== change.id))) throw new Error("标记名称已存在");
    if (change.kind === "create") {
      if (marks.definitions.length >= 64) throw new Error("最多可创建 64 个文件标记");
      const id = crypto.randomUUID();
      marks.definitions.push({ id, name, icon: change.icon });
      if (change.fileId) marks.assignments[change.fileId] = [...(marks.assignments[change.fileId] ?? []), id];
    } else {
      const mark = marks.definitions.find(mark => mark.id === change.id);
      if (!mark) throw new Error("标记已不存在");
      Object.assign(mark, {name, icon: change.icon});
    }
  }
  demoMarks = marks;
  return marks;
}

type ListEntry = { key: string; file: FileItem } | { key: string; mark?: FileMark; count: number };
export function markRows(files: FileItem[], marks: FileMarks, group: boolean, filter?: string): ListEntry[] {
  if (!group) return files.map(file => ({key: file.id, file}));
  const groups = new Map<string, FileItem[]>();
  for (const file of files) {
    const ids = marks.assignments[file.id];
    for (const id of (ids?.length ? ids : ["unmarked"])) {
      if (filter && id !== filter) continue;
      const bucket = groups.get(id);
      if (bucket) bucket.push(file); else groups.set(id, [file]);
    }
  }
  const rows: ListEntry[] = [];
  for (const mark of [...marks.definitions, undefined]) {
    const id = mark?.id ?? "unmarked", items = groups.get(id);
    if (!items) continue;
    rows.push({key: id, mark, count: items.length});
    for (const file of items) rows.push({key: id + ":" + file.id, file});
  }
  return rows;
}
