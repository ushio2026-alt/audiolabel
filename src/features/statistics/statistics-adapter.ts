import { canonicalMultiValue, orderedFields } from "../templates/template-model";
import { invoke } from "@tauri-apps/api/core";
import type { LabelDocument, Template } from "../../lib/contracts";
import type {
  JobSnapshot,
  StatisticsAdapter,
  StatisticsReport,
} from "./statistics-session";
import { matchesStatistics } from "./statistics-session";
export const nativeStatistics: StatisticsAdapter = {
  async open() {
    const session = await invoke<number>("open_statistics_session");
    return {
      start: (generation, fileIds, query, refresh) =>
        invoke("start_statistics", {
          session,
          generation,
          fileIds,
          query,
          refresh,
        }),
      status: (generation, includeReport = true) =>
        invoke("statistics_status", { session, generation, includeReport }),
      cancel: (generation) =>
        invoke("cancel_statistics", { session, generation }),
      setActive: (revision, active) =>
        invoke("set_statistics_active", { session, revision, active }),
      close: () => invoke("close_statistics_session", { session }),
    };
  },
};
/** Bounded in-memory browser demo. No filesystem or PCM access. */
export function previewStatistics(
  documents: Map<string, LabelDocument>,
  fields: string[],
  template?: () => Template,
  modified?: (id: string) => number | undefined,
): StatisticsAdapter {
  let serial = 0;
  const reports = new Map<number, { value: StatisticsReport; bytes: number }>();
  let retainedBytes = 0;
  const release = (id: number) => {
    retainedBytes -= reports.get(id)?.bytes ?? 0;
    reports.delete(id);
  };
  return {
    async open() {
      const id = ++serial;
      let closed = false;
      let current: JobSnapshot = {
        generation: 0,
        phase: "idle",
        scanned: 0,
        total: 0,
        report: null,
        error: null,
      };
      return {
        async start(
          generation,
          fileIds,
          query,
          _refresh,
          maxFiles = 50000,
          maxGroupFields = 4,
        ) {
          if (closed || generation <= current.generation)
            throw new Error("统计请求已过期");
          if (fileIds.length > maxFiles)
            throw new Error(
              `统计范围包含 ${fileIds.length} 个文件，超过设置上限 ${maxFiles}；请在设置中调整统计文件上限或缩小范围`,
            );
          if (query.fields.length < 1 || query.fields.length > maxGroupFields)
            throw new Error(
              `当前选择 ${query.fields.length} 个分组字段，允许 1–${maxGroupFields} 个；请调整分组字段或设置中的分组字段上限`,
            );
          if (query.dateRange && (!Number.isFinite(query.dateRange.startMs) || !Number.isFinite(query.dateRange.endMs) || query.dateRange.startMs < 0 || query.dateRange.startMs >= query.dateRange.endMs)) throw new Error("日期筛选范围无效");
          const report: StatisticsReport = {
            fields: query.fields,
            availableFields: [...fields],
            fieldValues: Object.create(null),
            groups: [],
            rows: 0,
            files: 0,
            total: fileIds.length,
            scanned: fileIds.length,
            issues: [],
            issueCount: 0,
          };
          const groups = new Map<string, StatisticsReport["groups"][number]>();
          const currentTemplate = template?.();
          const available = new Set(
            currentTemplate ? orderedFields(currentTemplate).map((f) => f.key) : fields,
          );
          let suggestionBytes = 0;
          const encoder = new TextEncoder();
          for (const id of new Set(fileIds)) {
            const timestamp = modified?.(id);
            if (query.dateRange && (timestamp === undefined || timestamp < query.dateRange.startMs || timestamp >= query.dateRange.endMs)) continue;
            const doc = documents.get(id);
            let matched = false;
            doc?.fields
              .filter(
                (f) => !["start_sec", "end_sec", "duration_sec"].includes(f),
              )
              .forEach((f) => available.add(f));
            for (const row of doc?.rows ?? []) {
              for (const [field, value] of Object.entries(row)) {
                if (!value || !available.has(field)) continue;
                const bytes = encoder.encode(value).length;
                const values = (report.fieldValues[field] ??= []);
                if (
                  values.length < 50 &&
                  bytes <= 8000 &&
                  suggestionBytes + bytes + 32 <= 256 * 1024 &&
                  !values.includes(value)
                ) {
                  values.push(value);
                  suggestionBytes += bytes + 32;
                }
              }
              if (!matchesStatistics(row, query.conditions)) continue;
              matched = true;
              report.rows++;
              const values = query.fields.map((f) =>
                  row[f] != null &&
                  currentTemplate?.fields.find((field) => field.key === f)
                    ?.kind === "multiselect"
                    ? canonicalMultiValue(row[f])
                    : (row[f] ?? null),
                ),
                key = JSON.stringify(values);
              const group = groups.get(key) ?? { values, rows: 0, fileIds: [] };
              group.rows++;
              if (!group.fileIds.includes(id)) group.fileIds.push(id);
              groups.set(key, group);
            }
            if (matched) report.files++;
          }
          report.availableFields = [...available];
          report.groups = [...groups.values()].sort((a, b) => b.rows - a.rows);
          const bytes = JSON.stringify(report).length * 2;
          if (bytes > 32 * 1024 * 1024)
            throw new Error("后台任务结果超过容量，请缩小范围");
          release(id);
          while (reports.size >= 16 || retainedBytes + bytes > 32 * 1024 * 1024)
            release(reports.keys().next().value!);
          reports.set(id, { value: report, bytes });
          retainedBytes += bytes;
          current = {
            generation,
            phase: "ready",
            report: null,
            scanned: fileIds.length,
            total: fileIds.length,
            error: null,
          };
        },
        async status(generation, includeReport = true) {
          if (closed || generation !== current.generation)
            return { ...current, generation, phase: "cancelled", report: null };
          const cached = reports.get(id);
          if (current.phase === "ready" && !cached)
            return { ...current, phase: "evicted", report: null };
          if (includeReport && cached) {
            reports.delete(id);
            reports.set(id, cached);
          }
          return {
            ...current,
            report: includeReport ? (cached?.value ?? null) : null,
          };
        },
        async setActive() {},
        async close() {
          release(id);
          closed = true;
          current = { ...current, report: null, phase: "cancelled" };
        },
        async cancel(generation) {
          if (generation >= current.generation) {
            release(id);
            current = {
              ...current,
              generation,
              phase: "cancelled",
              report: null,
            };
          }
        },
      };
    },
  };
}
