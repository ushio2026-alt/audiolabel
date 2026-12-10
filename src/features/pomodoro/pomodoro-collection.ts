import {
  PomodoroSession,
  type FocusRecord,
  type FocusStorage,
} from "./pomodoro-session";
export type PomodoroPage = {
  id: string;
  ordinal: number;
  kind: "pomodoro";
  reloadVersion: number;
};
/** Window owner: independent clocks, one serialized journal, explicitly ended closed pages. */
export class PomodoroCollection {
  private pages: PomodoroPage[] = [];
  private serial = 0;
  private history: FocusRecord[] = [];
  private initialized?: Promise<void>;
  private writes: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private clocks = new Map<
    string,
    { session: PomodoroSession; unsubscribe: () => void }
  >();
  constructor(
    private storage: FocusStorage,
    private notice: (
      kind: "reminder" | "complete",
      record: FocusRecord,
      ordinal: number,
    ) => void,
    private onError: (id: string, message: string) => void,
    private clock = Date.now,
  ) {}
  getSnapshot = () => this.pages;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish() {
    this.pages = [...this.pages];
    this.listeners.forEach((fn) => fn());
  }
  initialize() {
    return (this.initialized ??= this.storage
      .load()
      .then((records) => {
        this.history = records;
        this.serial = Math.max(
          0,
          ...records.map((record) => record.timerOrdinal ?? 0),
        );
        this.publish();
      })
      .catch((error) => {
        this.initialized = undefined;
        throw error;
      }));
  }
  async create() {
    await this.initialize();
    const page: PomodoroPage = {
      id: crypto.randomUUID(),
      ordinal: ++this.serial,
      kind: "pomodoro",
      reloadVersion: 0,
    };
    this.pages.push(page);
    this.attach(page);
    this.publish();
    return page;
  }
  private attach(page: PomodoroPage) {
    const id = page.id;
    const session = new PomodoroSession(
      {
        load: async () =>
          this.history.filter(
            (record) =>
              record.timerId === id || !this.clocks.has(record.timerId ?? ""),
          ),
        save: async (record) => {
          const saved = {
            ...record,
            timerId: id,
            timerOrdinal: page.ordinal,
          };
          const write = this.writes.then(() => this.storage.save(saved));
          this.writes = write.catch(() => {});
          await write;
          let bytes = 0;
          this.history = [
            saved,
            ...this.history.filter((old) => old.id !== saved.id),
          ]
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 100)
            .filter((record) => {
              bytes += new TextEncoder().encode(JSON.stringify(record)).length;
              return bytes <= 8 * 1024 * 1024;
            });
        },
      },
      (kind, record) => this.notice(kind, record, page.ordinal),
      this.clock,
    );
    let lastError = "";
    const unsubscribe = session.subscribe(() => {
      const error = session.getSnapshot().error;
      if (error && error !== lastError) this.onError(id, error);
      lastError = error;
    });
    this.clocks.set(id, { session, unsubscribe });
    void session.initialize();
  }
  get(id: string) {
    return this.clocks.get(id)?.session;
  }
  async close(id: string): Promise<boolean> {
    const entry = this.clocks.get(id);
    if (!entry) return true;
    entry.session.stop();
    if (!(await entry.session.savePending())) return false;
    entry.unsubscribe();
    this.clocks.delete(id);
    this.pages = this.pages.filter((page) => page.id !== id);
    this.publish();
    return true;
  }
  tick = () => {
    for (const entry of this.clocks.values()) entry.session.tick();
  };
  recordSave(
    workspace: { id: string; name: string } | undefined,
    fileId: string,
    added: number,
    edited = 0,
    deleted = 0,
  ) {
    for (const entry of this.clocks.values())
      entry.session.recordSave(workspace, fileId, added, edited, deleted);
  }
}
