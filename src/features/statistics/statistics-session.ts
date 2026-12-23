import { errorText } from "../../lib/errors";
import type { FileItem, Row } from "../../lib/contracts";
export type Condition = {
  field: string;
  value: string | null;
  operator?: "containsAny" | "containsAll" | "setEquals";
};
export type StatisticsQuery = { dateRange?: import("../../components/ui/date-range").DateWindow; dates?: import("../../components/ui/date-range").CalendarRange; fields: string[]; conditions: Condition[] };
export type StatisticsGroup = {
  values: (string | null)[];
  rows: number;
  fileIds: string[];
};
export type StatisticsReport = {
  fields: string[];
  availableFields: string[];
  fieldValues: Record<string, string[]>;
  groups: StatisticsGroup[];
  rows: number;
  files: number;
  scanned: number;
  total: number;
  issues: { fileId: string; message: string }[];
  issueCount: number;
};
export type JobSnapshot = {
  generation: number;
  phase:
    "idle" | "queued" | "running" | "ready" | "error" | "cancelled" | "evicted";
  scanned: number;
  total: number;
  report: StatisticsReport | null;
  error: string | null;
};
export interface StatisticsChannel {
  start(
    generation: number,
    fileIds: string[],
    query: StatisticsQuery,
    refresh: boolean,
    maxFiles?: number,
    maxGroupFields?: number,
  ): Promise<void>;
  status(generation: number, includeReport?: boolean): Promise<JobSnapshot>;
  setActive(revision: number, active: boolean): Promise<void>;
  close(): Promise<void>;
  cancel(generation: number): Promise<void>;
}
export interface StatisticsAdapter {
  open(): Promise<StatisticsChannel>;
}
export type StatisticsContext = {
  key: string;
  files: FileItem[];
  maxFiles?: number;
  maxGroupFields?: number;
};
type Snapshot = {
  phase: JobSnapshot["phase"];
  scanned: number;
  total: number;
  report?: StatisticsReport;
  error?: string;
  stale: boolean;
};
let nextGeneration = Date.now() * 1000;
/** Owns last-good results, cancellation, request ordering and bounded progress polling. */
export class StatisticsSession {
  private state: Snapshot = {
    phase: "idle",
    scanned: 0,
    total: 0,
    stale: false,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private started = 0;
  private pollVersion = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private context?: StatisticsContext;
  private query?: StatisticsQuery;
  private connection?: Promise<StatisticsChannel>;
  private active = true;
  private attentionVersion = 1;
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  constructor(private adapter: StatisticsAdapter) {}
  private channel() {
    if (!this.connection) {
      const connection = this.adapter.open();
      this.connection = connection;
      void connection.catch(() => {
        if (this.connection === connection) this.connection = undefined;
      });
    }
    return this.connection;
  }
  private patch(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  request(context: StatisticsContext, query: StatisticsQuery, refresh = false) {
    const changed =
      this.context?.key !== context.key ||
      JSON.stringify(this.query) !== JSON.stringify(query);
    this.stop();
    this.context = context;
    this.query = structuredClone(query);
    const generation = (this.generation = ++nextGeneration);
    this.patch({
      phase: "queued",
      scanned: 0,
      total: context.files.length,
      error: undefined,
      stale: true,
      ...(changed ? { report: undefined } : {}),
    });
    void this.run(generation, context, query, refresh);
  }
  refresh = () => {
    if (this.context && this.query)
      this.request(this.context, this.query, true);
  };
  /** Visibility only changes priority and result delivery, never job identity. */
  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    const revision = ++this.attentionVersion;
    if (!active) this.patch({ report: undefined });
    const connection = this.connection,
      generation = this.generation;
    if (connection)
      void connection
        .then((channel) => {
          if (connection === this.connection)
            return channel.setActive(revision, active);
        })
        .catch((error) => {
          if (
            connection === this.connection &&
            revision === this.attentionVersion
          )
            this.fail(generation, error);
        });
    if (this.started && this.started === this.generation) {
      clearTimeout(this.timer);
      void this.poll(this.generation);
    }
  }
  private async run(
    generation: number,
    context: StatisticsContext,
    query: StatisticsQuery,
    refresh: boolean,
  ) {
    try {
      const connection = this.channel(),
        channel = await connection;
      if (generation !== this.generation || connection !== this.connection)
        return;
      await channel.setActive(this.attentionVersion, this.active);
      if (generation !== this.generation) return;
      await channel.start(
        generation,
        context.files.map((f) => f.id),
        query,
        refresh,
        context.maxFiles,
        context.maxGroupFields,
      );
      if (generation !== this.generation) return;
      this.started = generation;
      await this.poll(generation);
    } catch (e) {
      this.fail(generation, e);
    }
  }
  private fail(generation: number, e: unknown) {
    if (!generation || generation !== this.generation) return;
    const error = errorText(e);
    this.patch({ phase: "error", error, stale: true });
  }
  private async poll(generation: number) {
    const pollVersion = ++this.pollVersion;
    const includeReport = this.active;
    try {
      const channel = await this.channel();
      if (generation !== this.generation) return;
      const value = await channel.status(generation, includeReport);
      if (
        generation !== this.generation ||
        value.generation !== generation ||
        pollVersion !== this.pollVersion
      )
        return;
      if (value.phase === "running" || value.phase === "queued") {
        this.patch({
          phase: value.phase,
          scanned: value.scanned,
          total: value.total,
        });
        this.timer = setTimeout(
          () => void this.poll(generation),
          this.active ? 180 : 750,
        );
      } else if (value.phase === "ready") {
        this.patch({
          phase: "ready",
          report: this.active ? (value.report ?? undefined) : undefined,
          scanned: value.scanned,
          total: value.total,
          stale: false,
          error: undefined,
        });
        // If visibility changed during a metadata-only response, fetch the payload once.
        if (this.active && !includeReport) void this.poll(generation);
      } else if (value.phase === "evicted") {
        this.patch({
          phase: "evicted",
          report: undefined,
          stale: true,
          error: "统计结果已回收，请重新加载",
        });
      } else this.fail(generation, value.error ?? "统计任务已取消，请刷新重试");
    } catch (e) {
      if (pollVersion === this.pollVersion) this.fail(generation, e);
    }
  }
  stop() {
    clearTimeout(this.timer);
    this.pollVersion++;
    const previous = this.generation,
      connection = this.connection;
    this.generation = 0;
    this.started = 0;
    if (previous && connection)
      void connection
        .then((channel) => channel.cancel(previous))
        .catch(() => {});
  }
  dispose() {
    this.stop();
    const connection = this.connection;
    this.connection = undefined;
    if (connection)
      void connection.then((channel) => channel.close()).catch(() => {});
    this.listeners.clear();
  }
}

export type StatisticsMatch = {
  workspaceId: string;
  pageId: string;
  queryKey: string;
  values: StatisticsGroup["values"];
  scopedFileId?: string;
  dateRange?: StatisticsQuery["dateRange"];
  fileIds: string[];
  conditions: Condition[];
};

// A hidden statistics tab polls metadata only. Keep its filter live on local
// commits without retaining the full report or rescanning the workspace.
export function matchAfterSave(
  match: StatisticsMatch, fileId: string, rows: readonly Row[], modifiedMs?: number | null,
): StatisticsMatch {
  if (match.scopedFileId && fileId !== match.scopedFileId) return match;
  const range = match.dateRange;
  if (range && modifiedMs === undefined) return match;
  const inRange = !range || (modifiedMs != null && modifiedMs >= range.startMs && modifiedMs < range.endMs);
  const included = inRange && rows.some(row => matchesStatistics(row, match.conditions));
  if (included === match.fileIds.includes(fileId)) return match;
  return {
    ...match,
    fileIds: included ? [...match.fileIds, fileId] : match.fileIds.filter(id => id !== fileId),
  };
}

export function resolveStatisticsMatch(match: StatisticsMatch, report: StatisticsReport) {
  const group = report.groups.find(({ values }) =>
    values.length === match.values.length && values.every((value, i) => value === match.values[i]),
  );
  const fileIds = group?.fileIds ?? [];
  const unchanged = fileIds.length === match.fileIds.length && fileIds.every((id, i) => id === match.fileIds[i]);
  return { group, match: unchanged ? match : { ...match, fileIds } };
}

export function matchesStatistics(row: Row, conditions: Condition[]) {
  return conditions.every((c) => {
    if (!c.operator) return (row[c.field] ?? null) === c.value;
    try {
      const values: unknown = JSON.parse(row[c.field] ?? "null"),
        expected: unknown = JSON.parse(c.value ?? "null");
      if (
        !Array.isArray(values) ||
        !Array.isArray(expected) ||
        !values.every((v) => typeof v === "string") ||
        !expected.every((v) => typeof v === "string")
      )
        return false;
      if (c.operator === "containsAny")
        return expected.some((v) => values.includes(v));
      if (c.operator === "containsAll")
        return expected.every((v) => values.includes(v));
      return (
        new Set(values).size === new Set(expected).size &&
        expected.every((v) => values.includes(v))
      );
    } catch {
      return false;
    }
  });
}
