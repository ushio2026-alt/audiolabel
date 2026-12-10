export type TimerSettings = {
  minutes: number;
  reminderMinutes: number;
  toastSeconds: number;
};
export type FocusEvent = {
  at: number;
  kind: "start" | "pause" | "resume" | "complete" | "stop" | "save";
  fileId?: string;
  workspaceId?: string;
  added?: number;
  edited?: number;
  deleted?: number;
};
export type FocusRecord = {
  id: string;
  timerId?: string;
  timerOrdinal?: number;
  workspaceId: string;
  workspaceName: string;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  status: "running" | "paused" | "complete" | "stopped" | "interrupted";
  workspaces?: Record<string, string>;
  settings: TimerSettings;
  elapsedMs: number;
  runningSince?: number;
  events: FocusEvent[];
};
export type FocusStorage = {
  load(): Promise<FocusRecord[]>;
  save(record: FocusRecord): Promise<void>;
};
export const defaultSettings: TimerSettings = {
  minutes: 25,
  reminderMinutes: 5,
  toastSeconds: 8,
};
export function validSettings(s: TimerSettings) {
  return (
    Number.isInteger(s.minutes) &&
    s.minutes >= 1 &&
    s.minutes <= 180 &&
    Number.isInteger(s.reminderMinutes) &&
    s.reminderMinutes >= 0 &&
    s.reminderMinutes <= 180 &&
    Number.isInteger(s.toastSeconds) &&
    s.toastSeconds >= 1 &&
    s.toastSeconds <= 60
  );
}
export function elapsed(record: FocusRecord, now: number) {
  return Math.min(
    record.settings.minutes * 60000,
    record.elapsedMs +
      (record.runningSince === undefined
        ? 0
        : Math.max(0, now - record.runningSince)),
  );
}
export function byWorkspace(
  records: readonly FocusRecord[],
  from = -Infinity,
  to = Infinity,
) {
  const groups = new Map<
    string,
    { id: string; name: string; files: Set<string>; added: number; edited: number; deleted: number }
  >();
  for (const record of records)
    for (const event of record.events) {
      if (
        event.kind !== "save" ||
        event.at < from ||
        event.at > to ||
        !event.fileId
      )
        continue;
      const id = event.workspaceId ?? `${record.id}:${record.workspaceId}`;
      let group = groups.get(id);
      if (!group) {
        group = {
          id,
          name: record.workspaces?.[id] ?? record.workspaceName,
          files: new Set(),
          added: 0,
          edited: 0,
          deleted: 0,
        };
        groups.set(id, group);
      }
      group.files.add(event.fileId);
      group.added += event.added ?? 0;
      group.edited += event.edited ?? 0;
      group.deleted += event.deleted ?? 0;
    }
  return [...groups.values()].map((group) => ({
    ...group,
    files: group.files.size,
  }));
}
export function totals(
  records: readonly FocusRecord[],
  from = -Infinity,
  to = Infinity,
) {
  return byWorkspace(records, from, to).reduce(
    (sum, group) => ({
      files: sum.files + group.files,
      added: sum.added + group.added,
      edited: sum.edited + group.edited,
      deleted: sum.deleted + group.deleted,
    }),
    { files: 0, added: 0, edited: 0, deleted: 0 },
  );
}
/** One independent clock; switching views does not change its lifetime. Saves are coalesced per record. */
export class PomodoroSession {
  private state: {
    ready: boolean;
    records: FocusRecord[];
    active?: FocusRecord;
    settings: TimerSettings;
    error: string;
    warning: string;
    pending: boolean;
    now: number;
  };
  private listeners = new Set<() => void>();
  private queued = new Map<string, FocusRecord>();
  private saving = false;
  private initialized?: Promise<void>;
  private reminderIndex = 0;
  private ownerId = crypto.randomUUID();
  constructor(
    private storage: FocusStorage,
    private notice: (
      kind: "reminder" | "complete",
      record: FocusRecord,
    ) => void,
    private clock = Date.now,
  ) {
    this.state = {
      ready: false,
      records: [],
      settings: defaultSettings,
      error: "",
      warning: "",
      pending: false,
      now: clock(),
    };
  }
  private now = () => Math.max(this.state.now, this.clock());
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private patch(value: Partial<typeof this.state>) {
    this.state = { ...this.state, ...value };
    this.listeners.forEach((fn) => fn());
  }
  initialize() {
    return (this.initialized ??= this.storage
      .load()
      .then((records) => {
        const recovered = records.map((r) =>
          r.status === "running" || r.status === "paused"
            ? {
                ...r,
                status: "interrupted" as const,
                endedAt: r.updatedAt,
                runningSince: undefined,
              }
            : r,
        );
        this.patch({
          ready: true,
          records: recovered,
          settings: records[0]?.settings ?? defaultSettings,
          error: "",
        });
      })
      .catch(() => {
        this.initialized = undefined;
        this.patch({ error: "专注记录读取失败，请重试" });
      }));
  }
  configure(settings: TimerSettings) {
    if (this.state.active || !validSettings(settings)) return false;
    this.patch({ settings: { ...settings } });
    return true;
  }
  start(workspace: { id: string; name: string } | undefined) {
    if (
      !this.state.ready ||
      this.state.active ||
      !workspace ||
      !validSettings(this.state.settings)
    )
      return;
    if (
      this.queued.size >= 100 ||
      [...this.queued.values()].reduce(
        (sum, r) => sum + new TextEncoder().encode(JSON.stringify(r)).length,
        0,
      ) >=
        8 * 1024 * 1024
    ) {
      this.patch({ error: "待保存记录已达上限，请先重试保存" });
      return;
    }
    const now = this.now();
    const record: FocusRecord = {
      id: crypto.randomUUID(),
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      startedAt: now,
      updatedAt: now,
      status: "running",
      settings: { ...this.state.settings },
      elapsedMs: 0,
      runningSince: now,
      events: [{ kind: "start", at: now }],
    };
    this.reminderIndex = 0;
    this.patch({ active: record, now, warning: "" });
    this.persist(record);
  }
  private update(record: FocusRecord) {
    this.patch({ active: record, now: this.now() });
    this.persist(record);
    if (
      record.events.length >= 10000 ||
      new TextEncoder().encode(JSON.stringify(record)).length >= 900000
    ) {
      this.finish("stop", this.now());
      this.patch({ warning: "本轮记录达到容量上限，已结束；可开始新一轮" });
    }
  }
  tick = () => {
    const now = this.now(),
      r = this.state.active;
    if (!r || r.status !== "running") return;
    const duration = elapsed(r, now);
    if (duration >= r.settings.minutes * 60000) {
      const end = r.runningSince! + r.settings.minutes * 60000 - r.elapsedMs;
      this.finish("complete", end);
      return;
    }
    const interval = r.settings.reminderMinutes * 60000;
    const index = interval ? Math.floor(duration / interval) : 0;
    if (index > this.reminderIndex) {
      this.reminderIndex = index;
      this.notice("reminder", r);
    }
    this.patch({ now });
    if (now - r.updatedAt >= 30000)
      this.update({
        ...r,
        updatedAt: now,
        elapsedMs: duration,
        runningSince: now,
      });
  };
  pause = () => {
    this.tick();
    const r = this.state.active;
    if (!r || r.status !== "running") return;
    const now = this.now();
    this.update({
      ...r,
      status: "paused",
      elapsedMs: elapsed(r, now),
      runningSince: undefined,
      updatedAt: now,
      events: [...r.events, { kind: "pause", at: now }],
    });
  };
  resume = () => {
    const r = this.state.active;
    if (!r || r.status !== "paused") return;
    const now = this.now();
    this.update({
      ...r,
      status: "running",
      runningSince: now,
      updatedAt: now,
      events: [...r.events, { kind: "resume", at: now }],
    });
  };
  stop = () => {
    this.tick();
    this.finish("stop", this.now());
  };
  private finish(kind: "stop" | "complete", at: number) {
    const r = this.state.active;
    if (!r) return;
    const record: FocusRecord = {
      ...r,
      status: kind === "stop" ? "stopped" : "complete",
      endedAt: at,
      updatedAt: at,
      elapsedMs: elapsed(r, at),
      runningSince: undefined,
      events: [...r.events, { kind, at }],
    };
    let bytes = 0;
    const records = [record, ...this.state.records]
      .slice(0, 100)
      .filter((r) => {
        bytes += new TextEncoder().encode(JSON.stringify(r)).length;
        return bytes <= 8 * 1024 * 1024;
      });
    this.patch({ active: undefined, records, now: at });
    this.persist(record);
    if (kind === "complete") this.notice("complete", record);
  }
  recordSave(
    workspace: { id: string; name: string } | undefined,
    fileId: string,
    added: number,
    edited = 0,
    deleted = 0,
  ) {
    this.tick();
    const r = this.state.active;
    if (!r || r.status !== "running" || !workspace) return;
    const now = this.now();
    const workspaceId = `${this.ownerId}:${workspace.id}`;
    this.update({
      ...r,
      updatedAt: now,
      elapsedMs: elapsed(r, now),
      runningSince: now,
      workspaces: { ...r.workspaces, [workspaceId]: workspace.name },
      events: [
        ...r.events,
        {
          kind: "save",
          at: now,
          fileId,
          workspaceId,
          added: Math.max(0, added),
          edited,
          deleted,
        },
      ],
    });
  }
  private persist(record: FocusRecord) {
    this.queued.set(record.id, structuredClone(record));
    this.patch({ pending: true });
    void this.flush();
  }
  retry = () => {
    if (!this.state.ready) void this.initialize();
    else void this.flush();
  };
  /** Closing must keep the page reachable until its final record is saved. */
  async savePending(): Promise<boolean> {
    if (!this.queued.size && !this.saving) return true;
    this.patch({ pending: true });
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (this.state.pending) return;
        unsubscribe();
        resolve(!this.state.error);
      });
      void this.flush();
    });
  }
  private async flush() {
    if (this.saving) return;
    this.saving = true;
    try {
      while (this.queued.size) {
        const [id, record] = this.queued.entries().next().value!;
        await this.storage.save(record);
        if (this.queued.get(id) === record) this.queued.delete(id);
      }
      this.patch({ pending: false, error: "" });
    } catch {
      this.patch({
        error: "专注记录保存失败，记录保留在当前窗口，请重试",
        pending: false,
      });
    } finally {
      this.saving = false;
    }
  }
}
