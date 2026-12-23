import { orderFiles } from "../../lib/file-order";
import { storageIdentity } from "../settings/annotation-storage";
import { RepairBatchError, type RepairBatchControl, type RepairEntry } from "../checks/repair-batch";
import { errorText } from "../../lib/errors";
import { t } from "../../lib/i18n";
import { quickAnnotationError, resolveQuickAnnotation } from "../quick-annotations/quick-annotations";
import { canonicalMultiValue, parseTemplate, templateRef } from "../templates/template-model";
import { shortcutError } from "../shortcuts/shortcuts";
import { defaults, makeRow } from "../../lib/annotation";
import type {
  AnnotationDeletePlan,
  AppConfig,
  AnnotationActivity,
  RepairPlan,
  RepairBatchItem,
  Boot,
  DesktopClient,
  FileItem,
  Opened,
  Row,
  TemplateRef,
  QuickAnnotation,
  TemplateMigrationRequest,
  TemplateMigrationPlan,
  TemplateMigrationApplied,
} from "../../lib/contracts";
import validateConfig from "../../lib/generated/config-validator.js";

type SaveListener = (
  event: { fileId: string; added: number; edited?: number; deleted?: number },
  rows?: readonly Row[],
) => void;

export type Failure = { code: string; message: string };
export type Outcome = { ok: true } | { ok: false; error: Failure };
export type Draft = {
  mode?: "timing";
  initial: { row: Readonly<Row>; start: number; end: number };
  index: number | null;
  row: Row;
  start: number;
  end: number;
  changed: boolean;
};
export type SessionSnapshot = {
  boot?: Boot;
  files: FileItem[];
  active?: FileItem;
  opened?: Opened;
  opening?: { file: FileItem; slow: boolean };
  phase: "booting" | "idle" | "loading" | "saving";
  selection: [number, number];
  selectionChannels: number[];
  wholeTracks: boolean;
  selected: number | null;
  draft?: Draft;
  error?: Failure;
  configuring: boolean;
  notice: string;
  lastAction: string;
  counts: Record<string, number>;
  durations: Record<string, number>;
  fileErrors: Record<string, string | undefined>;
  activity: AnnotationActivity[];
  history: { label: string; applied: boolean }[];
  canUndo: boolean;
  canRedo: boolean;
  documentVersion: number;
  audioVersion: number;
};
type Edit = { before: Row[]; after: Row[]; label: string; bytes: number };
const MAX_HISTORY_BYTES = 4 * 1024 * 1024;
const MAX_HISTORY = 20;
const success: Outcome = { ok: true };

function failure(error: unknown): Failure {
  if (error && typeof error === "object" && "message" in error)
    return {
      code: "code" in error ? String(error.code) : "OperationFailed",
      message: errorText(error),
    };
  return { code: "OperationFailed", message: errorText(error) };
}

/** A single document session owns all mutating workflow and revision bookkeeping. */
export class AnnotationSession {
  private state: SessionSnapshot = {
    phase: "booting",
    files: [],
    selection: [0, 0],
    selectionChannels: [],
    wholeTracks: false,
    selected: null,
    configuring: false,
    notice: "",
    lastAction: "就绪",
    counts: {},
    durations: {},
    fileErrors: {},
    activity: [],
    history: [],
    canUndo: false,
    canRedo: false,
    documentVersion: 0,
    audioVersion: 0,
  };
  private listeners = new Set<() => void>();
  private savedListeners = new Set<SaveListener>();
  onSaved = (fn: SaveListener) => {
    this.savedListeners.add(fn);
    return () => {
      this.savedListeners.delete(fn);
    };
  };
  private edits: Edit[] = [];
  private cursor = 0;
  private configBusy = false;
  private initializing?: Promise<Outcome>;
  constructor(private client: DesktopClient, private nextVisibleFile?: (id: string) => FileItem | undefined) {}
  private followingFile(id: string) {
    if (this.nextVisibleFile) return this.nextVisibleFile(id);
    const index = this.state.files.findIndex(file => file.id === id);
    return index >= 0 ? this.state.files[index + 1] : undefined;
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private catalogOrdinals = new Map<string, number | undefined>();
  private patch(patch: Partial<SessionSnapshot>) {
    if (patch.files) this.catalogOrdinals = new Map(patch.files.map(file => [file.id, file.ordinal]));
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private fail(error: unknown): Outcome {
    const value = failure(error);
    this.patch({ error: value, ...(value.code === "MigrationRecoveryRequired" && this.state.boot ? {boot:{...this.state.boot,migrationRecovery:value.message}} : {}) });
    return { ok: false, error: value };
  }
  dismissError = () => this.patch({ error: undefined });
  private available(draftAllowed = false, recoveryAllowed = false): boolean {
    if (this.state.boot?.migrationRecovery && !recoveryAllowed) { this.fail({ code: "MigrationRecoveryRequired", message: this.state.boot.migrationRecovery }); return false; }
    if (this.state.phase !== "idle" || this.configBusy) {
      this.fail(new Error("请等待当前操作完成"));
      return false;
    }
    if (!draftAllowed && this.state.draft) {
      this.fail(new Error("请先保存或取消当前标注编辑"));
      return false;
    }
    return true;
  }
  private historyState() {
    return {
      history: this.edits.map((edit, i) => ({
        label: edit.label,
        applied: i < this.cursor,
      })),
      canUndo: this.cursor > 0,
      canRedo: this.cursor < this.edits.length,
    };
  }
  initialize(): Promise<Outcome> {
    if (this.initializing) return this.initializing;
    this.initializing = this.client
      .bootstrap()
      .then((boot) => {
        this.patch({
          boot: { ...boot, template: parseTemplate(boot.template) },
          activity: boot.activity ?? [],
          phase: "idle",
          error: undefined,
          notice: boot.warnings.join("；"),
        });
        return success;
      })
      .catch((e) => {
        this.patch({ phase: "idle" });
        return this.fail(e);
      })
      .finally(() => {
        this.initializing = undefined;
      });
    return this.initializing;
  }
  async planTemplateMigration(workspace: string, fileIds: string[], request: TemplateMigrationRequest): Promise<TemplateMigrationPlan> {
    if (!this.available()) throw this.state.error;
    if (!this.client.planTemplateMigration) throw new Error("当前环境不支持模板迁移");
    this.patch({ phase: "saving", error: undefined });
    try { return await this.client.planTemplateMigration(workspace, fileIds, request, this.state.boot?.config); }
    catch (error) { this.fail(error); throw error; }
    finally { this.patch({ phase: "idle" }); }
  }
  private publishTemplateMigration(result: TemplateMigrationApplied, resetHistory=true) {
    if(resetHistory){this.edits = []; this.cursor = 0;}
    this.patch({ boot: this.state.boot ? { ...this.state.boot, config: result.config, template: parseTemplate(result.template), templateBound: result.templateBound ?? true, migrationRecovery: result.migrationRecovery ?? null } : undefined,
      ...this.historyState(), selected: resetHistory?null:this.state.selected, documentVersion: this.state.documentVersion + 1,
      ...(this.state.opened ? { opened: { ...this.state.opened, document: result.document, documentError: result.documentError } } : {}),
      ...(this.state.active ? { counts: result.document ? {...this.state.counts,[this.state.active.id]:result.document.rows.length} : this.state.counts,
        fileErrors:{...this.state.fileErrors,[this.state.active.id]:result.documentError ?? undefined} } : {}),
      notice: result.documentError ?? "模板和标注字段已同步，原文备份已保留", error: undefined });
  }
  private templateDocumentChanged(result: TemplateMigrationApplied) {
    return JSON.stringify(this.state.boot?.template)!==JSON.stringify(parseTemplate(result.template)) || this.state.opened?.document?.revision!==result.document?.revision;
  }
  async applyTemplateMigration(planId: string): Promise<TemplateMigrationApplied> {
    if (!this.available()) throw this.state.error;
    if (!this.client.applyTemplateMigration) throw new Error("当前环境不支持模板迁移");
    this.patch({ phase: "saving", error: undefined });
    try { const result = await this.client.applyTemplateMigration(planId); this.publishTemplateMigration(result); return result; }
    catch (error) { const outcome=this.fail(error); if (!outcome.ok && outcome.error.code === "MigrationRecoveryRequired") this.patch({ boot: this.state.boot ? { ...this.state.boot, migrationRecovery: outcome.error.message } : undefined }); throw error; }
    finally { this.patch({ phase: "idle" }); }
  }
  async refreshTemplateWorkspace(workspace: string): Promise<TemplateMigrationApplied> {
    if (!this.available()) throw this.state.error;
    if (!this.client.refreshTemplateWorkspace) throw new Error("当前环境不支持模板刷新");
    this.patch({phase:"saving",error:undefined});
    try {const result=await this.client.refreshTemplateWorkspace(workspace);
      const changed=this.templateDocumentChanged(result);
      this.publishTemplateMigration(result,changed);this.patch({notice:"模板和当前标注已重新读取，编辑草稿保留"});return result;
    }catch(error){this.fail(error);throw error;}finally{this.patch({phase:"idle"});}
  }
  async recoverTemplateMigration(): Promise<TemplateMigrationApplied> {
    if (!this.available(false, true)) throw this.state.error;
    if (!this.client.recoverTemplateMigration) throw new Error("当前环境不支持模板迁移");
    this.patch({ phase: "saving", error: undefined });
    try { const result=await this.client.recoverTemplateMigration(); this.publishTemplateMigration(result,this.templateDocumentChanged(result)); return result; }
    catch (error) { this.fail(error); throw error; }
    finally { this.patch({ phase: "idle" }); }
  }
  async useTemplate(
    workspace: string,
    fileIds: string[],
    reference?: TemplateRef,
  ): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    if (!this.client.activateTemplate || !this.state.boot) return success;
    this.patch({ phase: "saving", error: undefined });
    try {
      const activated = await this.client.activateTemplate(
        workspace,
        fileIds,
        reference,
      );
      const { template, bound: templateBound } = activated;
      if (reference) {
        this.edits = [];
        this.cursor = 0;
      }
      this.patch({
        boot: { ...this.state.boot, template, templateBound },
        ...this.historyState(),
        documentVersion: this.state.documentVersion + 1,
      });
      return success;
    } catch (e) {
      return this.fail(e);
    } finally {
      this.patch({ phase: "idle" });
    }
  }
  async activateFiles(files: FileItem[], targetId?: string): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    const target = files.find((f) => f.id === targetId);
    if (target) {
      const result = await this.open(target);
      if (!result.ok) return result;
    } else {
      const result = await this.closeAudio();
      if (!result.ok) return result;
    }
    this.updateCatalog(files);
    return success;
  }
  clearTemplateBinding() {
    if (this.state.boot) this.patch({ boot: { ...this.state.boot, templateBound: false } });
  }
  /** Removing another row must preserve the current audio, selection and undo history. */
  async removeFromList(fileId: string, replacementId?: string, catalog = this.state.files): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    const files = catalog.filter(file => file.id !== fileId);
    if (this.state.active?.id === fileId)
      return this.activateFiles(files, replacementId);
    this.updateCatalog(files);
    return success;
  }
  /** Metadata hydration must not overwrite opened/edited rows or invalidate checks. */
  hydrateSummaries(files: FileItem[]) {
    const counts = { ...this.state.counts }, durations = { ...this.state.durations }, fileErrors = { ...this.state.fileErrors };
    for (const file of files) {
      if (!file.summary || counts[file.id] !== undefined) continue;
      counts[file.id] = file.summary.rows;
      if (file.summary.duration !== null) durations[file.id] = file.summary.duration;
      fileErrors[file.id] = file.summary.error ?? undefined;
    }
    this.patch({ counts, durations, fileErrors });
  }
  private updateCatalog(files: FileItem[]) {
    this.patch({
      files,
      counts: Object.fromEntries(
        files.filter(f => f.id === this.state.active?.id || !f.summaryPending || f.summary).map((f) => [
          f.id,
          f.id === this.state.active?.id
            ? (this.state.opened?.document?.rows.length ?? 0)
            : (f.summary?.rows ?? 0),
        ]),
      ),
      durations: Object.fromEntries(
        files.flatMap((f) => {
          const duration =
            f.id === this.state.active?.id
              ? this.state.opened?.audio.duration
              : f.summary?.duration;
          return duration != null ? [[f.id, duration]] : [];
        }),
      ),
      fileErrors: Object.fromEntries(
        files.map((f) => [
          f.id,
          f.id === this.state.active?.id
            ? this.state.fileErrors[f.id]
            : (f.summary?.error ?? undefined),
        ]),
      ),
    });
  }
  async closeAudio(): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    try {
      await this.client.stop();
    } catch (e) {
      return this.fail(e);
    }
    this.edits = [];
    this.cursor = 0;
    this.patch({
      active: undefined,
      opened: undefined,
      selectionChannels: [], wholeTracks: false,
      selected: null,
      selection: [0, 0],
      ...this.historyState(),
      lastAction: "已关闭音频",
    });
    return success;
  }
  async import(paths: string[]): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    this.patch({ phase: "loading", error: undefined });
    try {
      const files = orderFiles(await this.client.importLocal(paths), paths);
      this.patch({
        files,
        counts: Object.fromEntries(
          files.map((f) => [
            f.id,
            f.summary?.rows ?? this.state.counts[f.id] ?? 0,
          ]),
        ),
        durations: Object.fromEntries(
          files.flatMap((f) =>
            f.summary?.duration != null ? [[f.id, f.summary.duration]] : [],
          ),
        ),
        fileErrors: Object.fromEntries(
          files.map((f) => [f.id, f.summary?.error ?? undefined]),
        ),
        documentVersion: this.state.documentVersion + 1,
        phase: "idle",
      });
      return !this.state.active && files[0]
        ? await this.open(files[0])
        : success;
    } catch (e) {
      this.patch({ phase: "idle" });
      return this.fail(e);
    }
  }
  async removeFile(): Promise<Outcome> {
    if (!this.available() || !this.state.active)
      return {
        ok: false,
        error: this.state.error ?? { code: "NoFile", message: "没有选中文件" },
      };
    const id = this.state.active.id;
    this.patch({ phase: "loading", error: undefined });
    try {
      const files = await this.client.removeLocal(id);
      const counts = { ...this.state.counts },
        durations = { ...this.state.durations };
      delete counts[id];
      delete durations[id];
      this.edits = [];
      this.cursor = 0;
      this.patch({
        files,
        active: undefined,
        opened: undefined,
        selectionChannels: [], wholeTracks: false,
        selection: [0, 0],
        selected: null,
        ...this.historyState(),
        phase: "idle",
        documentVersion: this.state.documentVersion + 1,
        counts,
        durations,
        notice: "已从列表移除；源音频和标注文件保留",
        lastAction: "移除",
      });
      return files[0] ? await this.open(files[0]) : success;
    } catch (e) {
      this.patch({ phase: "idle" });
      return this.fail(e);
    }
  }
  async open(file: FileItem, prepareView?: (fileId: string, audio: Opened["audio"]) => void): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    // Keep the previous document visible; only announce slow single-file opens.
    this.patch({
      phase: "loading",
      opening: { file, slow: false },
      error: undefined,
    });
    const timer = setTimeout(() => {
      this.patch({ opening: { file, slow: true } });
    }, 200);
    try {
      const opened = await this.client.openAudio(file.id);
      prepareView?.(file.id, opened.audio);
      const settings = this.state.boot?.config.annotation;
      const rows = opened.document?.rows;
      const preferred = (settings?.autoSelectOrdinal ?? 1) - 1;
      const selected = settings?.autoSelectAnnotation && !opened.documentError && rows?.length
        ? (rows[preferred] ? preferred : 0) : null;
      const row = selected === null ? undefined : rows?.[selected];
      this.edits = [];
      this.cursor = 0;
      this.patch({
        opened,
        selectionChannels: Array.from({ length: opened.audio.channels }, (_, index) => index),
        wholeTracks: false,
        audioVersion: this.state.audioVersion + 1,
        opening: undefined,
        active: file,
        phase: "idle",
        selected,
        selection: row ? [Number(row.start_sec), Number(row.end_sec)] : [0, 0],
        ...this.historyState(),
        counts: opened.document && opened.document.rows.length !== this.state.counts[file.id]
          ? { ...this.state.counts, [file.id]: opened.document.rows.length } : this.state.counts,
        durations: opened.audio.duration !== this.state.durations[file.id]
          ? { ...this.state.durations, [file.id]: opened.audio.duration } : this.state.durations,
        fileErrors: (opened.documentError ?? undefined) !== this.state.fileErrors[file.id]
          ? { ...this.state.fileErrors, [file.id]: opened.documentError ?? undefined } : this.state.fileErrors,
        notice: "打开",
        lastAction: "打开",
        error: opened.documentError
          ? { code: "InvalidDocument", message: opened.documentError }
          : undefined,
      });
      return success;
    } catch (e) {
      this.patch({
        phase: "idle",
        opening: undefined,
        fileErrors: { ...this.state.fileErrors, [file.id]: failure(e).message },
      });
      return this.fail(e);
    } finally {
      clearTimeout(timer);
    }
  }
  select(index: number, toggle = false) {
    const row = this.state.opened?.document?.rows[index];
    if (!row || !this.available()) return;
    if (toggle && this.state.selected === index) {
      const start = Number(row.start_sec);
      this.patch({ selected: null, selection: [start, start] });
      return;
    }
    this.patch({
      selected: index,
      wholeTracks: false,
      selectionChannels: Array.from({ length: this.state.opened!.audio.channels }, (_, i) => i),
      selection: [Number(row.start_sec), Number(row.end_sec)],
    });
  }
  /** Explicit source indices; empty means none. Stale views must not change the current file. */
  setSelectionChannels(channels: number[], fileId = this.state.active?.id, audioVersion = this.state.audioVersion, wholeTracks = this.state.wholeTracks) {
    if (audioVersion !== this.state.audioVersion || fileId !== this.state.active?.id || this.state.draft || this.state.phase !== "idle") return;
    const audio = this.state.opened?.audio;
    if (!audio) return;
    const count = audio.channels;
    if (channels.some(channel => !Number.isInteger(channel) || channel < 0 || channel >= count)) return;
    const selectionChannels = [...new Set(channels)].sort((a, b) => a - b);
    if (wholeTracks) {
      this.patch({
        selectionChannels, wholeTracks: selectionChannels.length > 0, selected: null,
        selection: [0, selectionChannels.length ? audio.duration : 0],
      });
    } else this.patch({ selectionChannels });
  }
  private canCreateInSelection(): boolean {
    const count = this.state.opened?.audio.channels;
    if (!count) return false;
    // The preference only applies to multichannel files; mono always uses CH1.
    const channel = count === 1 ? 1 : (this.state.boot?.config.annotation?.selectionChannel ?? 1);
    if (channel > count) {
      this.fail({ code: "AnnotationChannelUnavailable", message: t("当前文件没有 CH{0}，请在设置中更改选区标注通道。", [channel]) });
      return false;
    }
    if (!this.state.selectionChannels.includes(channel - 1)) {
      this.fail({ code: "AnnotationChannelNotSelected", message: t("选区必须包含 CH{0} 才能新增标注；请扩展通道选区。", [channel]) });
      return false;
    }
    return true;
  }
  setSelection(value: [number, number], channels = this.state.selectionChannels) {
    const duration = this.state.opened?.audio.duration;
    if (
      duration === undefined ||
      !value.every(Number.isFinite) ||
      this.state.draft
    )
      return;
    if (
      !this.state.wholeTracks && channels === this.state.selectionChannels &&
      value[0] === this.state.selection[0] &&
      value[1] === this.state.selection[1]
    )
      return;
    if (channels.some(i => !Number.isInteger(i) || i < 0 || i >= this.state.opened!.audio.channels)) return;
    value = [Math.min(...value), Math.max(...value)];
    this.patch({
      wholeTracks: false, selectionChannels: channels,
      selection: [
        Math.max(0, Math.min(duration, value[0])),
        Math.max(0, Math.min(duration, value[1])),
      ],
      selected: null,
    });
  }
  async beginQuickAnnotation(preset: QuickAnnotation): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    if (!this.state.boot) return this.fail(new Error("工作区尚未就绪"));
    if (!(this.state.selection[1] > this.state.selection[0]))
      return this.fail(new Error("请先选取有效的音频范围"));
    const error = quickAnnotationError(preset, this.state.boot.template);
    if (error) return this.fail(new Error(error));
    const resolved = resolveQuickAnnotation(preset, this.state.boot.template);
    if (!resolved.ok) return this.fail(new Error(resolved.error));
    const draft = this.createDraft(null, resolved.preset.values);
    if (!draft) return this.state.error
      ? { ok: false, error: this.state.error }
      : this.fail(new Error("请先选取有效的音频范围"));
    if (this.state.boot.config.annotation?.quickSaveMode === "confirm") {
      this.patch({ draft, selected: null, error: undefined });
      return success;
    }
    return this.submitDraft(draft, true);
  }
  beginEdit(index: number | null = null, preset?: Row) {
    const draft = this.createDraft(index, preset);
    if (draft) this.patch({ draft, selected: index, error: undefined });
  }
  /** A time-only draft shares persistence, conflicts and undo with form editing. */
  editTiming(index: number, range: [number, number]) {
    if (this.state.phase !== "idle" || !range.every(Number.isFinite)) return;
    const current = this.state.draft;
    if (current && (current.mode !== "timing" || current.index !== index)) return;
    const draft = current ?? this.createDraft(index);
    const audio = this.state.opened?.audio, template = this.state.boot?.template;
    if (!draft || !audio || !template || range[0] < 0 || range[1] > audio.duration ||
        Math.round(range[1] * audio.sampleRate) - Math.round(range[0] * audio.sampleRate) < Math.max(1, Math.ceil(template.minimumDurationMs * audio.sampleRate / 1000))) return;
    const changed = range[0] !== Number(draft.row.start_sec) || range[1] !== Number(draft.row.end_sec);
    if (!changed) { if (current) this.cancelDraft(); return; }
    this.patch({ draft: { ...draft, mode: "timing", start: range[0], end: range[1], changed },
      selected: index, selection: range, error: undefined });
  }
  private createDraft(index: number | null, preset?: Row): Draft | undefined {
    if (this.state.boot?.templateBound === false) {
      this.fail(new Error("请先为当前工作区选择标注模板"));
      return;
    }
    if (index === null && !(this.state.selection[1] > this.state.selection[0]))
      return;
    if (!this.available() || !this.state.opened?.document || !this.state.boot)
      return;
    if (index === null && !this.canCreateInSelection()) return;
    const row =
      index === null
        ? { ...defaults(this.state.boot.template), ...preset }
        : this.state.opened.document.rows[index];
    if (!row) return;
    const [start, end] =
      index === null
        ? this.state.selection
        : [Number(row.start_sec), Number(row.end_sec)];
    // Draft updates replace the row, so the opening values can share its initial reference.
    const initial = { row: { ...row }, start, end };
    return { index, initial, ...initial, changed: false };
  }
  updateDraft(
    change: Partial<Pick<Draft, "start" | "end">> & {
      field?: string;
      value?: string;
    },
  ) {
    const draft = this.state.draft;
    if (!draft || this.state.phase !== "idle") return;
    const { initial } = draft;
    const start = change.start ?? draft.start;
    const end = change.end ?? draft.end;
    const row = change.field ? { ...draft.row, [change.field]: change.value ?? "" } : draft.row;
    const changed = start !== initial.start || end !== initial.end || Object.keys(row).some(key => {
      const before = initial.row[key] ?? "";
      const after = row[key];
      if (before === after) return false;
      // The same options can be reselected in another order. Compare without rewriting the row.
      if (this.state.boot?.template.fields.find(field => field.key === key)?.kind === "multiselect")
        return canonicalMultiValue(before || "[]") !== canonicalMultiValue(after || "[]");
      return true;
    });
    this.patch({ draft: { ...draft, start, end, row, changed } });
  }
  cancelDraft() {
    if (this.state.phase === "idle")
      this.patch({ draft: undefined, error: undefined, ...(this.state.draft?.mode === "timing" ? { selection: [Number(this.state.draft.row.start_sec), Number(this.state.draft.row.end_sec)] as [number, number] } : {}) });
  }
  async submit(): Promise<Outcome> {
    if (!this.available(true)) return { ok: false, error: this.state.error! };
    const { draft, opened, boot } = this.state;
    if (!draft || !opened?.document || !boot)
      return this.fail(new Error("没有可保存的标注"));
    return this.submitDraft(draft);
  }
  private async submitDraft(draft: Draft, revealOnFailure = false): Promise<Outcome> {
    const { opened, boot } = this.state;
    if (!opened?.document || !boot) return this.fail(new Error("没有可保存的标注"));
    try {
      const row = makeRow(
        boot.template,
        draft.row,
        draft.start,
        draft.end,
        opened.audio.duration,
        opened.audio.sampleRate,
        boot.config.annotation?.timePrecision ?? "milliseconds",
      );
      const rows = [...opened.document.rows];
      if (draft.index === null) rows.push(row);
      else rows[draft.index] = row;
      // Saving can immediately remove this file from a pending/date filter.
      const activeId = this.state.active?.id;
      const next = draft.index === null && boot.config.workspace.autoAdvance && activeId
        ? this.followingFile(activeId)
        : undefined;
      const result = await this.commit(
        rows,
        draft.index === null ? "新增标注" : `修改标注 ${draft.index + 1}`,
        0, draft.index ?? undefined,
      );
      if (result.ok && draft.mode === "timing" && draft.index !== null) {
        const saved = this.state.opened!.document!.rows[draft.index];
        this.patch({ selected: draft.index, selection: [Number(saved.start_sec), Number(saved.end_sec)] });
      }
      if (!result.ok && revealOnFailure) this.patch({ draft });
      if (result.ok && next) return await this.open(next);
      return result;
    } catch (e) {
      if (revealOnFailure) this.patch({ draft });
      return this.fail(e);
    }
  }
  async removeSelected(): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    const { selected, opened } = this.state;
    if (selected === null || !opened?.document)
      return this.fail(new Error("请先选择标注记录"));
    return this.commit(
      opened.document.rows.filter((_, i) => i !== selected),
      `删除标注 ${selected + 1}`,
    );
  }
  async duplicateSelected(): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    const { selected, opened } = this.state;
    if (selected === null || !opened?.document)
      return this.fail(new Error("请先选择标注记录"));
    return this.commit(
      [...opened.document.rows, { ...opened.document.rows[selected] }],
      "复制标注",
    );
  }
  async splitSelected(position: number): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    const { selected, opened, boot } = this.state;
    if (selected === null || !opened?.document || !boot)
      return this.fail(new Error("请先选择标注记录"));
    const row = opened.document.rows[selected];
    try {
      const left = makeRow(
        boot.template,
        row,
        Number(row.start_sec),
        position,
        opened.audio.duration,
        opened.audio.sampleRate,
        boot.config.annotation?.timePrecision ?? "milliseconds",
      );
      const right = makeRow(
        boot.template,
        row,
        position,
        Number(row.end_sec),
        opened.audio.duration,
        opened.audio.sampleRate,
        boot.config.annotation?.timePrecision ?? "milliseconds",
      );
      const rows = [...opened.document.rows];
      rows.splice(selected, 1, left, right);
      return this.commit(rows, "按播放头拆分标注", 0, selected);
    } catch (e) {
      return this.fail(e);
    }
  }
  async undo(): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    if (!this.cursor) return success;
    return this.commit(this.edits[this.cursor - 1].before, "撤销", -1);
  }
  async redo(): Promise<Outcome> {
    if (!this.available()) return { ok: false, error: this.state.error! };
    if (this.cursor >= this.edits.length) return success;
    return this.commit(this.edits[this.cursor].after, "重做", 1);
  }
  private async commit(
    rows: Row[],
    label: string,
    historyDirection: -1 | 0 | 1 = 0,
    editedIndex?: number,
  ): Promise<Outcome> {
    const { active, opened } = this.state;
    if (!active || !opened?.document)
      return this.fail(new Error("当前文档不可写"));
    this.patch({ phase: "saving", error: undefined });
    try {
      const before = opened.document.rows;
      const result = await this.client.saveLabels(
        active.id,
        opened.document.revision,
        rows,
        this.state.boot ? templateRef(this.state.boot.template) : undefined,
        label,
        active.ordinal,
      );
      // Emit only after durable label success; undo/redo never count as newly created work.
      const after = result.document.rows;
      const oldRow = editedIndex === undefined ? undefined : before[editedIndex];
      const newRow = editedIndex === undefined ? undefined : after[editedIndex];
      const edited = oldRow && newRow && Object.keys({ ...oldRow, ...newRow }).some(key => oldRow[key] !== newRow[key]);
      const savedEvent = {
        ...(edited ? { edited: 1 } : {}),
        ...(!historyDirection && after.length < before.length ? { deleted: before.length - after.length } : {}),
        fileId: active.id,
        added: historyDirection
          ? 0
          : Math.max(0, result.document.rows.length - before.length),
      };
      for (const listener of this.savedListeners) {
        try {
          listener(savedEvent, after);
        } catch {
          /* Observers cannot turn a successful label write into failure. */
        }
      }
      let historyNotice = "";
      if (historyDirection) this.cursor += historyDirection;
      else {
        this.edits = this.edits.slice(0, this.cursor);
        const bytes =
          (JSON.stringify(before).length +
            JSON.stringify(result.document.rows).length) *
          2;
        if (bytes <= MAX_HISTORY_BYTES) {
          this.edits.push({
            before,
            after: result.document.rows,
            label,
            bytes,
          });
          while (
            this.edits.length > MAX_HISTORY ||
            this.edits.reduce((sum, edit) => sum + edit.bytes, 0) >
              MAX_HISTORY_BYTES
          )
            this.edits.shift();
        } else {
          this.edits = [];
          historyNotice = "；本次文档超过历史容量，历史已清空";
        }
        this.cursor = this.edits.length;
      }
      this.patch({
        phase: "idle",
        opened: { ...opened, document: result.document },
        activity: result.activity ?? this.state.activity,
        draft: undefined,
        selected: null,
        counts: {
          ...this.state.counts,
          [active.id]: result.document.rows.length,
        },
        ...this.historyState(),
        documentVersion: this.state.documentVersion + 1,
        fileErrors: { ...this.state.fileErrors, [active.id]: undefined },
        lastAction: `${label}已保存`,
        notice:
          (result.warnings.join("；") || `${label}已保存`) + historyNotice,
      });
      return success;
    } catch (e) {
      this.patch({ phase: "idle" });
      return this.fail(e);
    }
  }
  async deleteAnnotationFile(fileId: string, plan: AnnotationDeletePlan): Promise<void> {
    if (!this.available()) throw new Error(this.state.error?.message ?? "请先完成当前操作");
    const file = this.state.files.find(file => file.id === fileId);
    if (!file) throw new Error("文件已离开当前工作区");
    if (!this.client.deleteAnnotationFile || !plan.exists) throw new Error("没有可删除的标注文件");
    this.patch({ phase: "saving", error: undefined });
    try {
      const result = await this.client.deleteAnnotationFile(fileId, plan, file.ordinal);
      const active = this.state.active?.id === fileId;
      if (active) { this.edits = []; this.cursor = 0; }
      this.patch({
        activity: result.activity ?? this.state.activity,
        opened: active && this.state.opened ? { ...this.state.opened, document: result.documentError ? null : result.document, documentError: result.documentError ?? null } : this.state.opened,
        files: this.state.files.map(file => file.id === fileId ? { ...file, summary: { rows: result.document.rows.length, duration: file.summary?.duration ?? null, error: result.documentError ?? null } } : file),
        counts: { ...this.state.counts, [fileId]: result.document.rows.length },
        fileErrors: { ...this.state.fileErrors, [fileId]: result.documentError ?? undefined },
        ...(active ? { selected: null, ...this.historyState() } : {}),
        documentVersion: this.state.documentVersion + 1,
        notice: result.warnings.join("；") || "标注文件已删除",
      });
    } catch (error) { this.fail(error); throw error; }
    finally { this.patch({ phase: "idle" }); }
  }
  async repairFormat(fileId: string, reference: TemplateRef, plan: RepairPlan): Promise<{ backup: string }> {
    let result!: { backup: string };
    await this.repairFormats([{ fileId, plan }], reference, { stopped: () => false, started: () => {}, completed: (_index, value) => { result = value; } });
    return result;
  }
  /** Keep the workspace locked for the batch; disk commits remain serial and individually recoverable. */
  async repairFormats(entries: readonly RepairEntry[], reference: TemplateRef, control: RepairBatchControl): Promise<void> {
    if (!this.available()) throw new Error(this.state.error?.message ?? "请先完成当前操作");
    const { boot } = this.state;
    if (!boot || entries.some(entry => !this.catalogOrdinals.has(entry.fileId)) ||
      (boot.template.id !== reference.id || (boot.template.revision ?? 1) !== reference.revision)) throw new Error("工作区或模板已切换，请重新检查");
    if (!entries.length || entries.length > 50000 || new Set(entries.map(entry => entry.fileId)).size !== entries.length) throw new Error("转换范围须为 1–50000 个不同文件");
    if (!this.client.repairAnnotationFormat) throw new Error("当前环境不支持格式转换");
    this.patch({ phase: "saving", error: undefined });
    let counts: Record<string, number> = {};
    let activity: AnnotationActivity[] = [];
    let activityBase: AnnotationActivity[] | undefined;
    let opened: Opened | undefined;
    let savedIds: string[] = [];
    let publishedAt = Date.now();
    const warnings = new Set<string>();
    const publish = () => {
      if (!savedIds.length) return;
      const recentIds = new Set(activity.map(entry => entry.id));
      this.patch({
        counts: { ...this.state.counts, ...counts },
        activity: [...activity.reverse(), ...(activityBase ?? this.state.activity).filter(entry => !recentIds.has(entry.id))].slice(0, 1000),
        ...(opened ? { opened, selected: null, ...this.historyState() } : {}),
        documentVersion: this.state.documentVersion + savedIds.length,
        notice: [...warnings].join("；") || "标注格式已转换，原文件已备份",
      });
      // Deliver all durable-save events in the same publication turn. Workbench
      // subscribers render once, while recency/focus bookkeeping still sees every file.
      for (const fileId of savedIds) for (const listener of this.savedListeners) {
        try { listener({ fileId, added: 0 }); } catch { /* Committed write remains successful. */ }
      }
      counts = {}; activity = []; activityBase = undefined; opened = undefined; savedIds = [];
      publishedAt = Date.now();
    };
    const accept = (index: number, result: RepairBatchItem & { activity?: AnnotationActivity[] | null }) => {
      const { fileId } = entries[index];
      counts[fileId] = result.rows;
      if (result.activityDelta) {
        activity.push(result.activityDelta);
        if (activity.length > 1000) activity.splice(0, activity.length - 1000);
      } else if (result.activity) { activityBase = result.activity; activity = []; }
      if (result.document && this.state.active?.id === fileId && this.state.opened?.document) {
        this.edits = []; this.cursor = 0;
        opened = { ...this.state.opened, document: result.document };
      }
      for (const warning of result.warnings) warnings.add(warning);
      savedIds.push(fileId);
      control.completed(index, { backup: result.backup });
      if (Date.now() - publishedAt >= 500) publish();
    };
    try {
      if (this.client.repairAnnotationBatch && entries.length > 1) {
        for (let offset = 0; offset < entries.length && !control.stopped(); offset += 64) {
          const chunk = entries.slice(offset, offset + 64);
          const indices = new Map(chunk.map((entry, index) => [entry.fileId, offset + index]));
          const seen = new Set<string>();
          const receive = (items: RepairBatchItem[]) => {
            for (const item of items) {
              const index = indices.get(item.fileId);
              if (index === undefined || seen.has(item.fileId)) continue;
              seen.add(item.fileId); control.started(index); accept(index, item);
            }
          };
          const controller = new AbortController();
          const timer = setInterval(() => { if (control.stopped()) controller.abort(); }, 50);
          control.started(offset);
          try {
            const result = await this.client.repairAnnotationBatch(chunk.map(({ fileId, plan }) => ({ fileId, expectedRevision: plan.revision, ordinal: this.catalogOrdinals.get(fileId) })), reference, this.state.active?.id, receive, controller.signal);
            receive(result.results);
            if (result.error) throw new RepairBatchError(result.failedFileId ?? chunk[0].fileId, result.error.code, result.error.message);
            if (result.stopped) break;
            if (seen.size !== chunk.length) throw new Error("转换结果不完整，请重新检查文件状态");
          } finally { clearInterval(timer); }
        }
      } else {
        for (const [index, { fileId, plan }] of entries.entries()) {
          if (control.stopped()) break;
          control.started(index);
          const result = await this.client.repairAnnotationFormat(fileId, reference, plan.revision, this.catalogOrdinals.get(fileId));
          accept(index, { ...result, fileId, rows: result.document.rows.length });
        }
      }
      publish();
    } catch (error) { publish(); this.fail(error); throw error; }
    finally { this.patch({ phase: "idle" }); }
  }
  async configure(config: AppConfig): Promise<Outcome> {
    if (this.state.boot?.migrationRecovery) return this.fail({code:"MigrationRecoveryRequired",message:this.state.boot.migrationRecovery});
    if (this.configBusy) return this.fail(new Error("配置正在保存"));
    const storageChanged = storageIdentity(this.state.boot?.config.annotation) !== storageIdentity(config.annotation);
    if (storageChanged && (this.state.draft || this.state.phase !== "idle")) return this.fail(new Error("请先完成当前操作，保存或放弃标注编辑。"));
    this.configBusy = true;
    this.patch({ configuring: true });
    try {
      if (!validateConfig(config))
        throw new Error(
          `配置不符合 schema：${validateConfig.errors?.map((e) => e.instancePath || "/").join(", ")}`,
        );
      const bindingError = shortcutError(config.shortcuts, config.quickAnnotations);
      if (bindingError) throw new Error(bindingError);
      const refreshed = await this.client.saveConfig(config);
      if (storageChanged) {
        const catalog = new Map(refreshed?.files?.map(file => [file.id, file]));
        this.edits = []; this.cursor = 0;
        this.patch({
          ...this.historyState(), selected: null,
          documentVersion: this.state.documentVersion + 1,
          ...(refreshed?.files ? {
            files: this.state.files.map(file => catalog.has(file.id) ? { ...catalog.get(file.id)!, sortPath: file.sortPath } : file),
            counts: Object.fromEntries(refreshed.files.map(f => [f.id, f.summary?.rows ?? 0])),
            fileErrors: Object.fromEntries(refreshed.files.map(f => [f.id, f.summary?.error ?? undefined])),
          } : {}),
          ...(this.state.opened ? { opened: { ...this.state.opened, annotationModifiedMs: catalog.get(this.state.active?.id ?? "")?.summary?.annotationModifiedMs, document: refreshed?.document ?? null, documentError: refreshed?.document ? null : "标注文件设置已更改，请重新打开音频" } } : {}),
        });
      }
      this.patch({
        boot: this.state.boot ? { ...this.state.boot, config } : undefined,
      });
      return success;
    } catch (e) {
      return this.fail(e);
    } finally {
      this.configBusy = false;
      this.patch({ configuring: false });
    }
  }
}
