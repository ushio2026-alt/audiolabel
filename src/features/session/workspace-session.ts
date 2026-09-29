import type { RecentSource } from "./recent-sources";
import type { DesktopClient, FileItem } from "../../lib/contracts";
import { AnnotationSession } from "./annotation-session";
import type { Range } from "../timeline/model";
export type WorkspaceTab = {
  id: string;
  name: string;
  files: FileItem[];
  activeId?: string;
  query: string;
  filter: string;
  ascending: boolean;
  view?: Range;
  selection: Range;
  visits: string[];
  cursor: number;
};
type Snapshot = {
  tabs: WorkspaceTab[];
  activeId?: string;
  busy: boolean;
  error: string;
};
/** Owns catalog isolation and navigation transactions; only the active audio is decoded. */
export class WorkspaceSession {
  private state: Snapshot = { tabs: [], busy: false, error: "" };
  private listeners = new Set<() => void>();
  private serial = 0;
  private operating = false;
  private views = new Map<string, Range>();
  constructor(
    private client: DesktopClient,
    readonly annotations: AnnotationSession,
  ) {}
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private patch(value: Partial<Snapshot>) {
    this.state = { ...this.state, ...value };
    this.listeners.forEach((fn) => fn());
  }
  dismissError = () => this.patch({ error: "" });
  private async transaction(work: () => Promise<void>, foreground = true) {
    const session = this.annotations.getSnapshot();
    if (
      this.operating ||
      session.phase !== "idle" ||
      (foreground && session.draft)
    ) {
      this.patch({ error: "请先完成当前操作，保存或放弃标注编辑。" });
      return false;
    }
    this.operating = true;
    this.patch({ busy: foreground, error: "" });
    try {
      await work();
      return true;
    } catch (e) {
      this.patch({ error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      this.operating = false;
      if (foreground) this.patch({ busy: false });
    }
  }
  private async activate(tab: WorkspaceTab) {
    const result = await this.annotations.activateFiles(
      tab.files,
      tab.activeId,
    );
    if (!result.ok) throw new Error(result.error.message);
    this.annotations.setSelection(tab.selection);
    if (tab.view) this.views.set(tab.id, tab.view);
    else this.views.delete(tab.id);
    this.patch({ activeId: tab.id });
  }
  private capture() {
    const s = this.annotations.getSnapshot();
    const current = this.state.tabs.find((t) => t.id === this.state.activeId);
    if (current && current.activeId !== s.active?.id)
      this.views.delete(current.id);
    this.patch({
      tabs: this.state.tabs.map((t) =>
        t.id === this.state.activeId
          ? {
              ...t,
              view: this.views.get(t.id) ?? t.view,
              activeId: s.active?.id,
              selection: s.selection,
              ...(t.activeId !== s.active?.id
                ? {
                    view: undefined,
                    visits: s.active
                      ? [...t.visits.slice(0, t.cursor + 1), s.active.id].slice(
                          -100,
                        )
                      : t.visits,
                    cursor: s.active ? Math.min(t.cursor + 1, 99) : t.cursor,
                  }
                : {}),
              files: this.captureCatalog(t.files),
            }
          : t,
      ),
    });
  }
  private captureCatalog(files: FileItem[]) {
    const s = this.annotations.getSnapshot();
    let changed = false;
    const next = files.map((f) => {
      const summary = {
        rows: s.counts[f.id] ?? f.summary?.rows ?? 0,
        duration: s.durations[f.id] ?? f.summary?.duration ?? null,
        error: s.fileErrors[f.id] ?? null,
      };
      if (
        summary.rows === f.summary?.rows &&
        summary.duration === f.summary?.duration &&
        summary.error === f.summary?.error
      )
        return f;
      changed = true;
      return { ...f, summary };
    });
    return changed ? next : files;
  }
  synchronize() {
    if (
      !this.state.busy &&
      this.state.tabs.find((t) => t.id === this.state.activeId)?.activeId !==
        this.annotations.getSnapshot().active?.id
    )
      this.capture();
  }
  private async retain() {
    await this.client.retainLocal([
      ...new Set(this.state.tabs.flatMap((t) => t.files.map((f) => f.id))),
    ]);
  }
  openSource(paths: string[], name: string) {
    return this.transaction(async () => {
      if (this.state.tabs.length >= 12)
        throw new Error("最多打开 12 个工作区，请先关闭一个标签。");
      this.capture();
      const files = await this.client.importLocal(paths);
      const tab: WorkspaceTab = {
        id: `workspace-${++this.serial}`,
        name,
        files,
        activeId: files[0]?.id,
        query: "",
        filter: "all",
        ascending: true,
        selection: [0, 0],
        visits: files[0] ? [files[0].id] : [],
        cursor: files[0] ? 0 : -1,
      };
      const result = await this.annotations.activateFiles(files, tab.activeId);
      if (!result.ok) {
        await this.retain();
        throw new Error(result.error.message);
      }
      this.patch({
        tabs: [...this.state.tabs, tab],
        activeId: tab.id,
        error: "",
      });
      await this.retain();
    });
  }
  openRecentSource(source: RecentSource) {
    // Reimport directories to discover files added or removed since the previous visit.
    return source.kind === "directory"
      ? this.openSource([source.path], source.name)
      : this.openRecentFile(source.path, source.name);
  }
  openRecentFile(path: string, name: string) {
    const tabs = this.state.tabs;
    const current = tabs.find((t) => t.id === this.state.activeId);
    for (const tab of current
      ? [current, ...tabs.filter((t) => t !== current)]
      : tabs) {
      const file = tab.files.find((f) => f.path === path);
      if (file) return this.openFile(tab.id, file.id);
    }
    return this.openSource([path], name);
  }
  switchTab(id: string) {
    if (id === this.state.activeId) return Promise.resolve(true);
    return this.transaction(async () => {
      if (id === this.state.activeId) return;
      this.capture();
      const target = this.state.tabs.find((t) => t.id === id);
      if (!target) throw new Error("工作区已关闭");
      await this.activate(target);
    });
  }
  openFile(tabId: string, fileId: string) {
    if (
      tabId === this.state.activeId &&
      this.annotations.getSnapshot().active?.id === fileId &&
      !this.annotations.getSnapshot().error
    )
      return Promise.resolve(true);
    return this.transaction(async () => {
      this.capture();
      const target = this.state.tabs.find((t) => t.id === tabId);
      if (!target) throw new Error("工作区已关闭");
      if (!target.files.some((f) => f.id === fileId))
        throw new Error("文件不属于此工作区");
      const visits = target.visits.slice(0, target.cursor + 1);
      if (visits.at(-1) !== fileId) visits.push(fileId);
      if (visits.length > 100) visits.shift();
      const next = {
        ...target,
        activeId: fileId,
        view: target.activeId === fileId ? target.view : undefined,
        selection:
          target.activeId === fileId ? target.selection : ([0, 0] as Range),
        visits,
        cursor: visits.length - 1,
      };
      await this.activate(next);
      this.patch({
        tabs: this.state.tabs.map((t) => (t.id === tabId ? next : t)),
      });
    });
  }
  visit(delta: number) {
    return this.transaction(async () => {
      this.capture();
      const tab = this.state.tabs.find((t) => t.id === this.state.activeId);
      if (!tab) return;
      const cursor = tab.cursor + delta,
        id = tab.visits[cursor];
      if (!id) return;
      const next = {
        ...tab,
        activeId: id,
        cursor,
        selection: [0, 0] as Range,
        view: undefined,
      };
      await this.activate(next);
      this.patch({
        tabs: this.state.tabs.map((t) => (t.id === tab.id ? next : t)),
      });
    });
  }
  updateView(view: Range) {
    if (this.state.activeId) this.views.set(this.state.activeId, view);
  }
  updateTab(
    value: Partial<
      Pick<WorkspaceTab, "query" | "filter" | "ascending" | "view">
    >,
  ) {
    this.patch({
      tabs: this.state.tabs.map((t) =>
        t.id === this.state.activeId ? { ...t, ...value } : t,
      ),
    });
  }
  closeEditor() {
    return this.transaction(async () => {
      this.capture();
      const r = await this.annotations.closeAudio();
      if (!r.ok) throw new Error(r.error.message);
      this.patch({
        tabs: this.state.tabs.map((t) =>
          t.id === this.state.activeId
            ? { ...t, activeId: undefined, view: undefined, selection: [0, 0] }
            : t,
        ),
      });
    });
  }
  closeTab(id: string) {
    const foreground = this.state.activeId === id;
    return this.transaction(async () => {
      if (foreground) this.capture();
      const index = this.state.tabs.findIndex((t) => t.id === id);
      if (index < 0) return;
      const remaining = this.state.tabs.filter((t) => t.id !== id);
      if (this.state.activeId === id) {
        const next = remaining[Math.min(index, remaining.length - 1)];
        if (next) await this.activate(next);
        else {
          const r = await this.annotations.activateFiles([]);
          if (!r.ok) throw new Error(r.error.message);
          this.patch({ activeId: undefined });
        }
      }
      this.views.delete(id);
      this.patch({ tabs: remaining });
      await this.retain();
    }, foreground);
  }
}
