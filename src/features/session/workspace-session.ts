import { orderFiles } from "../../lib/file-order";
import { storageIdentity } from "../settings/annotation-storage";
import { ioConcurrency } from "../../lib/io-concurrency";
import { t } from "../../lib/i18n";
import { readWindow } from "../../lib/read-window";
import { errorText } from "../../lib/errors";
import type { RecentSource } from "./recent-sources";
import type { AudioSnapshot, AnnotationDeletePlan, AppConfig, ImportProgress, DesktopClient, FileItem, TemplateRef, TemplateMigrationRequest, TemplateMigrationPlan, TemplateMigrationApplied } from "../../lib/contracts";
import { AnnotationSession } from "./annotation-session";
import type { Range } from "../timeline/model";
import {
  remainingTabs,
  tabsToClose,
  type CloseTabs,
} from "../workbench/sidebar-tabs";
export type WorkspaceTab = {
  id: string;
  name: string;
  sourcePaths: string[];
  revision: number;
  files: FileItem[];
  activeId?: string;
  lastAnnotatedId?: string;
  deletedRecent?: { file: FileItem; reason: "annotation" | "removed" | "missing" };
  markFilter?: string;
  groupByMark?: boolean;
  collapsedMarkGroups?: string[];
  annotationDates?: import("../../components/ui/date-range").CalendarRange;
  query: string;
  filter: string;
  ascending: boolean;
  view?: Range;
  selection: Range;
  channelScope?: { channels: number[]; wholeTracks: boolean };
  visits: string[];
  cursor: number;
};
export const workspaceKey = (tab: Pick<WorkspaceTab, "sourcePaths">) => JSON.stringify([...tab.sourcePaths].sort());
export type WorkspaceProgress = Omit<ImportProgress, "phase"> & {
  phase: ImportProgress["phase"] | "preparing" | "opening";
};
type Snapshot = {
  tabs: WorkspaceTab[];
  activeId?: string;
  busy: boolean;
  operation?: "source" | "navigation";
  reloadingId?: string;
  error: string;
  warning?: string;
  sourceProgress?: WorkspaceProgress;
  sourceName?: string;
  summaryProgress?: WorkspaceProgress;
  summaryName?: string;
};
/** Owns catalog isolation and navigation transactions; only the active audio is decoded. */
export class WorkspaceSession {
  private state: Snapshot = { tabs: [], busy: false, error: "" };
  private listeners = new Set<() => void>();
  private serial = 0;
  private operating = false;
  private importAttempt = 0;
  private summaryGeneration = 0;
  private disposed = false;
  resume() { this.disposed = false; void this.hydrateSummaries(); }
  dispose() { this.dateReads.clear(); this.disposed = true; ++this.summaryGeneration; this.listeners.clear(); }
  private migrationPlan?: {id:string;tabId:string};
  private views = new Map<string, Range>();
  constructor(
    private client: DesktopClient,
    readonly annotations: AnnotationSession,
    private prepareFullView?: (fileId: string, audio: AudioSnapshot) => void,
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
  private async transaction(
    work: () => Promise<void>,
    options: {
      foreground?: boolean;
      reloadingId?: string;
      source?: boolean;
      keepSummaries?: boolean;
    } = {},
  ) {
    const { foreground = true, reloadingId, source = false } = options;
    const session = this.annotations.getSnapshot();
    if (
      this.operating ||
      session.configuring ||
      session.phase !== "idle" ||
      (foreground && session.draft)
    ) {
      this.patch({ error: "请先完成当前操作，保存或放弃标注编辑。" });
      return false;
    }
    this.operating = true;
    if (!options.keepSummaries) ++this.summaryGeneration;
    this.patch({
      busy: foreground,
      operation: foreground ? (source ? "source" : "navigation") : undefined,
      reloadingId,
      error: "",
      warning: undefined,
      sourceProgress: undefined,
      sourceName: undefined,
      ...(!options.keepSummaries && { summaryProgress: undefined, summaryName: undefined }),
    });
    try {
      await work();
      return true;
    } catch (e) {
      this.patch({ error: errorText(e) });
      return false;
    } finally {
      this.operating = false;
      ++this.importAttempt;
      if (foreground || reloadingId)
        this.patch({
          busy: false,
          operation: undefined,
          reloadingId: undefined,
          sourceProgress: undefined,
          sourceName: undefined,
        });
      if (!options.keepSummaries) void this.hydrateSummaries();
    }
  }
  async configure(config: AppConfig) {
    if (this.operating) return { ok: false as const, error: { code: "Busy", message: "请等待当前操作完成" } };
    ++this.summaryGeneration; this.patch({ summaryProgress: undefined });
    const before = this.annotations.getSnapshot().documentVersion;
    const result = await this.annotations.configure(config);
    const state = this.annotations.getSnapshot();
    if (result.ok && before !== state.documentVersion) {
      const refreshed = new Map(state.files.map(file => [file.id, file.summary]));
      this.patch({ tabs: this.state.tabs.map(tab => ({ ...tab, revision: tab.revision + 1, files: tab.files.map(file => ({
        ...file, summaryPending: !refreshed.get(file.id), summary: {
          rows: state.counts[file.id] ?? 0, duration: file.summary?.duration ?? null, error: state.fileErrors[file.id] ?? null,
          annotationModifiedMs: refreshed.get(file.id)?.annotationModifiedMs,
        },
      })) })) });
    }
    void this.hydrateSummaries();
    return result;
  }
  private templateWorkspace(tab: WorkspaceTab) {
    return workspaceKey(tab);
  }
  async planTemplateMigration(request: TemplateMigrationRequest): Promise<TemplateMigrationPlan> {
    let plan: TemplateMigrationPlan | undefined; let failure: unknown;
    const ok = await this.transaction(async () => {
      const tab = this.state.tabs.find(t => t.id === this.state.activeId);
      if (!tab) throw new Error("请先打开一个工作区");
      try {plan=await this.annotations.planTemplateMigration(this.templateWorkspace(tab), tab.files.map(f=>f.id), request);} catch(error){failure=error;throw error;}
    });
    if (!ok || !plan) throw failure ?? new Error(this.state.error || "迁移预检失败");
    this.migrationPlan={id:plan.id,tabId:this.state.activeId!};
    return plan;
  }
  async applyTemplateMigration(planId: string): Promise<TemplateMigrationApplied> {
    if(this.migrationPlan?.id!==planId || this.migrationPlan.tabId!==this.state.activeId) throw {code:"MigrationScope",message:"工作区或确认计划已切换，请重新检查"};
    this.migrationPlan=undefined;
    let result: TemplateMigrationApplied | undefined; let failure: unknown;
    const ok = await this.transaction(async () => {
      try { result=await this.annotations.applyTemplateMigration(planId); }
      catch (error) { failure=error; throw error; }
      this.patch({tabs:this.state.tabs.map(tab=>({...tab,revision:tab.revision+1}))});
    });
    if (!ok || !result) throw failure ?? new Error(this.state.error || "迁移失败");
    return result;
  }
  async refreshTemplateWorkspace() {
    let result: TemplateMigrationApplied | undefined; let failure:unknown;
    const ok=await this.transaction(async()=>{
      const tab=this.state.tabs.find(t=>t.id===this.state.activeId);
      if(!tab)throw new Error("请先打开一个工作区");
      try {result=await this.annotations.refreshTemplateWorkspace(this.templateWorkspace(tab));}catch(error){failure=error;throw error;}
      this.migrationPlan=undefined;
      this.patch({tabs:this.state.tabs.map(t=>t.id===tab.id?{...t,revision:t.revision+1}:t)});
    });
    if(!ok||!result)throw failure??new Error(this.state.error||"模板刷新失败");return result;
  }
  async applyTemplate(reference: TemplateRef) {
    return this.transaction(async () => {
      const tab = this.state.tabs.find((t) => t.id === this.state.activeId);
      if (!tab) throw new Error("请先打开一个工作区");
      const result = await this.annotations.useTemplate(
        this.templateWorkspace(tab),
        tab.files.map((f) => f.id),
        reference,
      );
      if (!result.ok) throw new Error(result.error.message);
      this.patch({
        tabs: this.state.tabs.map((t) =>
          t.id === tab.id ? { ...t, revision: t.revision + 1 } : t,
        ),
      });
    });
  }
  private async activate(tab: WorkspaceTab) {
    const previous = this.state.tabs.find((t) => t.id === this.state.activeId);
    const sameCatalog = previous?.id === tab.id && previous.files === tab.files;
    if (this.client.activateTemplate && !sameCatalog) {
      const binding = await this.annotations.useTemplate(
        this.templateWorkspace(tab),
        tab.files.map((f) => f.id),
      );
      if (!binding.ok) throw new Error(binding.error.message);
    }
    const existingFile = sameCatalog
      ? tab.files.find(file => file.id === tab.activeId) : undefined;
    const result = existingFile ? await this.annotations.open(existingFile, tab.view ? undefined : this.prepareFullView)
      : await this.annotations.activateFiles(tab.files, tab.activeId);
    if (!result.ok) {
      if (previous && !sameCatalog)
        await this.annotations.useTemplate(
          this.templateWorkspace(previous),
          previous.files.map((f) => f.id),
        );
      throw new Error(result.error.message);
    }
    const snapshot = this.annotations.getSnapshot();
    const channels = tab.channelScope?.channels.filter(channel => channel < (snapshot.opened?.audio.channels ?? 0));
    if (snapshot.selected === null) {
      if (tab.channelScope?.wholeTracks && channels) {
        this.annotations.setSelectionChannels(channels, tab.activeId, snapshot.audioVersion, true);
      } else {
        this.annotations.setSelection(tab.selection, channels);
      }
    }
    if (tab.view) this.views.set(tab.id, tab.view);
    else this.views.delete(tab.id);
    if (this.state.activeId !== tab.id) this.patch({ activeId: tab.id });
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
              channelScope: s.wholeTracks || s.selectionChannels.length !== s.opened?.audio.channels
                ? { channels: s.selectionChannels, wholeTracks: s.wholeTracks } : undefined,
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
      if (f.summaryPending && (s.counts[f.id] === undefined || (s.active?.id !== f.id && f.summary?.annotationModifiedMs === undefined))) return f;
      const summary = {
        ...f.summary,
        annotationModifiedMs: f.summary?.annotationModifiedMs !== undefined ? f.summary.annotationModifiedMs : (f.summaryPending && s.active?.id === f.id ? s.opened?.annotationModifiedMs : undefined),
        rows: s.counts[f.id] ?? f.summary?.rows ?? 0,
        duration: s.durations[f.id] ?? f.summary?.duration ?? null,
        error: s.fileErrors[f.id] ?? null,
      };
      if (
        !f.summaryPending &&
        summary.rows === f.summary?.rows &&
        summary.duration === f.summary?.duration &&
        summary.error === f.summary?.error &&
        summary.annotationModifiedMs === f.summary?.annotationModifiedMs
      )
        return f;
      changed = true;
      return { ...f, summary, summaryPending: false };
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
    await this.client.retainLocal(
      [...new Set(this.state.tabs.flatMap((t) => t.files.map((f) => f.id)))],
      this.state.tabs.map((t) => this.templateWorkspace(t)),
    );
  }
  private async latestAnnotated(files: FileItem[], previous?: string) {
    const fallback = files.some(file => file.id === previous) ? previous : undefined;
    if (!this.client.latestAnnotated) return fallback;
    try {
      return await this.client.latestAnnotated(files.map(file => file.id)) ?? undefined;
    } catch {
      // Recency is auxiliary: keep opening files and reach the normal retain/rollback path.
      this.patch({ warning: "最近标注位置读取失败；文件仍可正常打开，请稍后刷新工作区重试。" });
      return fallback;
    }
  }
  /** Only the active workspace reads ahead; switching resumes its remaining unknowns. */
  private async hydrateSummaries() {
    const read = this.client.readFileSummaries;
    const tab = this.state.tabs.find(tab => tab.id === this.state.activeId);
    if (!read || !tab || this.disposed) return;
    const generation = ++this.summaryGeneration;
    const active = () => !this.disposed && generation === this.summaryGeneration && this.state.activeId === tab.id;
    const captured = this.captureCatalog(tab.files);
    const pending = captured.filter(file => file.summaryPending);
    if (!pending.length) return;
    const batches: string[][] = [];
    for (let i = 0; i < pending.length; i += 256) batches.push(pending.slice(i, i + 256).map(file => file.id));
    const workspace = this.templateWorkspace(tab);
    let completed = captured.length - pending.length, publishedAt = 0;
    const updates = new Map<string, FileItem>();
    const publish = () => {
      if (!active()) return;
      const current = this.state.tabs.find(item => item.id === tab.id)!;
      let tabs = this.state.tabs;
      if (updates.size) {
        // Capture current edits before merging a delayed read. Known rows always win.
        const files = this.captureCatalog(current.files).map(file => file.summaryPending && updates.has(file.id)
          ? { ...file, summary: updates.get(file.id)!.summary, summaryPending: false } : file);
        this.annotations.hydrateSummaries([...updates.values()]);
        updates.clear();
        tabs = this.state.tabs.map(item => item.id === tab.id ? { ...item, files } : item);
      }
      this.patch({ tabs, summaryName: tab.name, summaryProgress: completed < captured.length
        ? { phase: "reading", completed, total: captured.length, discovered: captured.length } : undefined });
      publishedAt = Date.now();
    };
    publish();
    try {
      for await (const { value: files } of readWindow(batches, ids => read(workspace, ids), active, () => ioConcurrency(this.annotations.getSnapshot().boot?.config, this.annotations.getSnapshot().boot?.ioCapabilities).catalogConcurrency)) {
        for (const file of files) updates.set(file.id, file);
        completed += files.length;
        // Catalog publication rebuilds O(N) snapshots; cap progress updates at
        // two per second so a slow render cannot consume every read interval.
        if (Date.now() - publishedAt >= 500 || completed === captured.length) publish();
      }
      if (active()) {
        if (updates.size) publish();
        if (this.state.summaryProgress) this.patch({ summaryProgress: undefined });
      }
    } catch (error) {
      if (active()) { publish(); this.patch({ summaryProgress: undefined, warning: t("文件摘要读取未完成，请重新加载工作区重试：{0}", [errorText(error)]) }); }
    }
  }
  private async importCatalog(paths: string[], name: string) {
    const attempt = ++this.importAttempt;
    this.patch({ sourceName: name, sourceProgress: { phase: "scanning", completed: 0, total: null, discovered: 0 } });
    try {
      const files = await this.client.importLocal(paths, progress => {
        if (attempt === this.importAttempt) this.patch({ sourceProgress: progress });
      });
      this.patch({ sourceProgress: { phase: "preparing", completed: files.length, total: files.length, discovered: files.length } });
      return orderFiles(files, paths).map((file, index) => ({ ...file, ordinal: index + 1 }));
    } finally {
      // A channel message already in flight must not overwrite the next stage or attempt.
      if (attempt === this.importAttempt) ++this.importAttempt;
    }
  }
  private openingSource() {
    if (this.state.sourceProgress) this.patch({ sourceProgress: { ...this.state.sourceProgress, phase: "opening" } });
  }
  openSource(paths: string[], name: string) {
    return this.transaction(
      async () => {
        this.capture();
        const files = await this.importCatalog(paths, name);
        const activity = this.annotations.getSnapshot().activity;
        let deletedRecent: WorkspaceTab["deletedRecent"];
        if (activity.some(item => item.action === "删除标注文件")) {
          const catalog = new Map(files.map(file => [file.id, file]));
          const recent = activity.find(item => catalog.has(item.fileId));
          if (recent?.action === "删除标注文件") {
            deletedRecent = { file: catalog.get(recent.fileId)!, reason: "annotation" };
          }
        }
        const tab: WorkspaceTab = {
          id: `workspace-${++this.serial}`,
          name,
          sourcePaths: [...paths],
          revision: 0,
          files,
          activeId: files[0]?.id,
          deletedRecent,
          lastAnnotatedId: deletedRecent ? undefined : await this.latestAnnotated(files),
          query: "",
          filter: "all",
          ascending: true,
          selection: [0, 0],
          visits: files[0] ? [files[0].id] : [],
          cursor: files[0] ? 0 : -1,
        };
        try {
          this.openingSource();
          await this.activate(tab);
        } catch (e) {
          await this.retain();
          throw e;
        }
        this.patch({
          tabs: [...this.state.tabs, tab],
          activeId: tab.id,
          error: "",
        });
        await this.retain();
      },
      { source: true },
    );
  }
  openRecentSource(source: RecentSource) {
    // Reimport directories to discover files added or removed since the previous visit.
    return source.kind === "directory"
      ? this.openSource([source.path], source.name)
      : this.openRecentFile(source.path, source.name);
  }
  reloadTab(id: string) {
    const foreground = id === this.state.activeId;
    return this.transaction(
      async () => {
        if (foreground) this.capture();
        const target = this.state.tabs.find((tab) => tab.id === id);
        if (!target) return;
        const files = await this.importCatalog(target.sourcePaths, target.name);
        const available = new Set(files.map((file) => file.id));
        const activeId =
          !target.activeId || available.has(target.activeId)
            ? target.activeId
            : files[0]?.id;
        const sameFile = activeId === target.activeId;
        const visits = sameFile
          ? target.visits.filter((id) => available.has(id))
          : activeId
            ? [activeId]
            : [];
        const missing = target.lastAnnotatedId && !available.has(target.lastAnnotatedId)
          ? target.files.find(file => file.id === target.lastAnnotatedId) : undefined;
        const deletedRecent = missing ? { file: missing, reason: "missing" as const } : target.deletedRecent;
        const latest = await this.latestAnnotated(files, target.lastAnnotatedId);
        const next: WorkspaceTab = {
          ...target, deletedRecent,
          lastAnnotatedId: deletedRecent ? undefined : latest,
          files,
          activeId,
          visits,
          revision: target.revision + 1,
          cursor: sameFile
            ? target.visits
                .slice(0, target.cursor + 1)
                .filter((id) => available.has(id)).length - 1
            : visits.length - 1,
          view: sameFile ? target.view : undefined,
          channelScope: sameFile ? target.channelScope : undefined,
          selection: sameFile ? target.selection : [0, 0],
        };
        if (foreground) {
          try {
            this.openingSource();
            await this.activate(next);
          } catch (error) {
            await this.retain();
            throw error;
          }
          next.selection = this.annotations.getSnapshot().selection;
        }
        this.patch({
          tabs: this.state.tabs.map((tab) => (tab.id === id ? next : tab)),
        });
        await this.retain();
      },
      { foreground, reloadingId: id, source: true },
    );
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
  private async activateNavigation(tab: WorkspaceTab, navigation: Pick<WorkspaceTab, "activeId" | "view" | "channelScope" | "selection" | "visits" | "cursor">) {
    await this.activate({ ...tab, ...navigation });
    // Reads can publish while openAudio is pending. Merge navigation into the current catalog.
    this.patch({ tabs: this.state.tabs.map(t => t.id === tab.id ? { ...t, ...navigation } : t) });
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
      await this.activateNavigation(target, {
        activeId: fileId,
        view: target.activeId === fileId ? target.view : undefined,
        channelScope: target.activeId === fileId ? target.channelScope : undefined,
        selection:
          target.activeId === fileId ? target.selection : ([0, 0] as Range),
        visits,
        cursor: visits.length - 1,
      });
    }, { keepSummaries: tabId === this.state.activeId });
  }
  visit(delta: number) {
    return this.transaction(async () => {
      this.capture();
      const tab = this.state.tabs.find((t) => t.id === this.state.activeId);
      if (!tab) return;
      const cursor = tab.cursor + delta,
        id = tab.visits[cursor];
      if (!id) return;
      await this.activateNavigation(tab, {
        activeId: id,
        visits: tab.visits,
        cursor,
        channelScope: undefined,
        selection: [0, 0] as Range,
        view: undefined,
      });
    }, { keepSummaries: true });
  }
  async deleteAnnotationFile(tabId: string, fileId: string, plan: AnnotationDeletePlan) {
    const ok = await this.transaction(async () => {
      if (this.state.activeId !== tabId || !this.state.tabs.find(tab => tab.id === tabId)?.files.some(file => file.id === fileId)) throw new Error("工作区已切换，请重新选择文件");
      await this.annotations.deleteAnnotationFile(fileId, plan);
      const summary = this.annotations.getSnapshot().files.find(file => file.id === fileId)?.summary;
      this.patch({ tabs: this.state.tabs.map(tab => tab.files.some(file => file.id === fileId) ? {
        ...tab, revision: tab.revision + 1,
        ...(tab.lastAnnotatedId === fileId ? {
          lastAnnotatedId: undefined, deletedRecent: { file: tab.files.find(file => file.id === fileId)!, reason: "annotation" as const },
        } : {}),
        files: tab.files.map(file => file.id === fileId ? { ...file, summary: { ...(summary ?? { rows: 0, duration: file.summary?.duration ?? null, error: null }), annotationModifiedMs: null } } : file),
      } : tab) });
    });
    if (!ok) throw new Error(this.state.error || "请先完成当前操作，保存或放弃标注编辑。");
    const tab = this.state.tabs.find(tab => tab.id === tabId);
    if (tab) void this.refreshAnnotationDate(tab, fileId);
  }
  private dateReadSerial = 0;
  private dateReads = new Map<string, number>();
  private catalogIds = new WeakMap<FileItem[], Set<string>>();
  recordAnnotation(fileId: string) {
    const tab = this.state.tabs.find((tab) => tab.id === this.state.activeId);
    if (!tab) return;
    let ids = this.catalogIds.get(tab.files);
    if (!ids) { ids = new Set(tab.files.map(file => file.id)); this.catalogIds.set(tab.files, ids); }
    if (!ids.has(fileId)) return;
    this.patch({
      tabs: this.state.tabs.map((item) =>
        item.id === tab.id ? { ...item, lastAnnotatedId: fileId, deletedRecent: undefined } : item,
      ),
    });
    return this.refreshAnnotationDate(tab, fileId);
  }
  private async refreshAnnotationDate(tab: WorkspaceTab, fileId: string) {
    if (!this.client.readFileSummaries) return;
    const storage = storageIdentity(this.annotations.getSnapshot().boot?.config.annotation);
    const request = ++this.dateReadSerial;
    this.dateReads.set(fileId, request);
    try {
      const [item] = await this.client.readFileSummaries(this.templateWorkspace(tab), [fileId]);
      if (this.disposed || this.dateReads.get(fileId) !== request || storage !== storageIdentity(this.annotations.getSnapshot().boot?.config.annotation) || item?.id !== fileId) return;
      this.patch({ tabs: this.state.tabs.map(current => ({ ...current, files: current.files.map(file => file.id === fileId ? {
        ...file, summary: { rows: file.summary?.rows ?? 0, duration: file.summary?.duration ?? null, error: file.summary?.error ?? null, annotationModifiedMs: item.summary?.annotationModifiedMs ?? null },
      } : file) })) });
      return item.summary?.annotationModifiedMs ?? null;
    } catch {
      if (!this.disposed && this.dateReads.get(fileId) === request) this.patch({ warning: "标注已保存，但日期读取失败；请刷新工作区后重试日期筛选。" });
    } finally { if (this.dateReads.get(fileId) === request) this.dateReads.delete(fileId); }
  }
  updateView(view: Range) {
    if (this.state.activeId) this.views.set(this.state.activeId, view);
  }
  updateTab(
    value: Partial<
      Pick<WorkspaceTab, "query" | "filter" | "ascending" | "view" | "annotationDates" | "markFilter" | "groupByMark" | "collapsedMarkGroups">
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
            ? { ...t, activeId: undefined, view: undefined, selection: [0, 0], channelScope: undefined }
            : t,
        ),
      });
    });
  }
  removeFile(tabId: string, fileId: string, neighborId?: string | null) {
    return this.transaction(async () => {
      this.capture();
      const tab = this.state.tabs.find((item) => item.id === tabId);
      if (!tab || tabId !== this.state.activeId)
        throw new Error("请先切换到此工作区");
      if (!tab.files.some((file) => file.id === fileId)) return;
      const files = tab.files.filter((file) => file.id !== fileId);
      const removingActive = tab.activeId === fileId;
      let activeId = tab.activeId;
      if (removingActive) {
        activeId = files.find((file) => file.id === neighborId)?.id;
        if (!activeId && neighborId === undefined) {
          const collator = new Intl.Collator("zh-CN", { numeric: true });
          const ordered = [...tab.files].sort((a, b) =>
            collator.compare(a.name, b.name) * (tab.ascending ? 1 : -1),
          );
          const index = ordered.findIndex((file) => file.id === fileId);
          activeId = ordered[index + 1]?.id ?? ordered[index - 1]?.id;
        }
      }
      const binding = await this.annotations.useTemplate(
        this.templateWorkspace(tab), files.map((file) => file.id),
      );
      if (!binding.ok) throw new Error(binding.error.message);
      const result = await this.annotations.removeFromList(fileId, activeId, tab.files);
      if (!result.ok) {
        await this.annotations.useTemplate(this.templateWorkspace(tab), tab.files.map((file) => file.id));
        throw new Error(result.error.message);
      }
      const visits = tab.visits.filter((id) => id !== fileId);
      let cursor = tab.visits.slice(0, tab.cursor + 1).filter((id) => id !== fileId).length - 1;
      if (removingActive && activeId) {
        visits.splice(cursor + 1);
        visits.push(activeId);
        cursor = visits.length - 1;
      }
      const next: WorkspaceTab = {
        ...tab, files, activeId, visits, cursor,
        revision: tab.revision + 1,
        ...(tab.lastAnnotatedId === fileId ? {
          lastAnnotatedId: undefined, deletedRecent: { file: tab.files.find(file => file.id === fileId)!, reason: "removed" as const },
        } : {}),
        channelScope: removingActive ? undefined : tab.channelScope,
        selection: removingActive ? [0, 0] : tab.selection,
        view: removingActive ? undefined : tab.view,
      };
      if (removingActive) this.views.delete(tab.id);
      this.patch({ tabs: this.state.tabs.map((item) => item.id === tab.id ? next : item) });
      await this.retain();
    });
  }
  closeTab(id: string, scope: CloseTabs = "current") {
    const closed = tabsToClose(this.state.tabs, id, scope);
    const foreground = closed.includes(this.state.activeId ?? "");
    return this.transaction(
      async () => {
        if (foreground) this.capture();
        if (!closed.length) return;
        const remaining = remainingTabs(
          this.state.tabs,
          this.state.activeId,
          closed,
        );
        if (foreground) {
          const next = remaining.tabs.find(
            (tab) => tab.id === remaining.activeId,
          );
          if (next) await this.activate(next);
          else {
            const r = await this.annotations.activateFiles([]);
            if (!r.ok) throw new Error(r.error.message);
            this.annotations.clearTemplateBinding();
            this.patch({ activeId: undefined });
          }
        }
        closed.forEach((id) => this.views.delete(id));
        this.patch(remaining);
        await this.retain();
      },
      { foreground },
    );
  }
}
