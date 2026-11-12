import { RepairBatchError, type RepairBatch } from "./repair-batch";
import { readWindow } from "../../lib/read-window";
import type { DesktopClient, RepairPlan, TemplateRef } from "../../lib/contracts";
import { errorText } from "../../lib/desktop";
import type { CheckResult } from "./checks-session";
export type Repair = (fileId: string, template: TemplateRef, plan: RepairPlan) => Promise<{ backup: string }>;
type Entry = { issue: CheckResult; plan: RepairPlan };
type Result = { fileId: string; name: string; backup: string };
type Snapshot = {
  phase: "loading" | "confirm" | "running" | "done" | "error" | "stopped";
  total: number; prepared: number; completed: number; rows: number;
  added: string[]; removed: string[]; targetFields: string[];
  current: string; error: string; results: Result[];
};
/** One serial batch owns its immutable scope, confirmation, revision checks and partial outcome. */
export class RepairSession {
  private entries: Entry[] = [];
  private listeners = new Set<() => void>();
  private generation = 0;
  private stopRequested = false;
  private state: Snapshot;
  private issues: CheckResult[];
  constructor(issues: readonly CheckResult[], private reference: TemplateRef, private plan: NonNullable<DesktopClient["planAnnotationRepair"]>, private repair: Repair, private concurrency: () => number = () => 4, private repairBatch?: RepairBatch) {
    this.issues = [...new Map(issues.map(issue => [issue.fileId, { ...issue }])).values()];
    this.reference = { ...reference };
    this.state = { phase: "loading", total: this.issues.length, prepared: 0, completed: 0, rows: 0, added: [], removed: [], targetFields: [], current: "", error: "", results: [] };
  }
  getSnapshot = () => this.state;
  filesPage(offset: number) { return this.entries.slice(offset, offset + 50).map(entry => ({ id: entry.issue.fileId, path: entry.plan.path })); }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private patch(value: Partial<Snapshot>) { this.state = { ...this.state, ...value }; this.listeners.forEach(fn => fn()); }
  dispose() { ++this.generation; this.stopRequested = true; this.listeners.clear(); }
  stop = () => { this.stopRequested = true; };
  async prepare() {
    const generation = ++this.generation;
    this.stopRequested = false; this.entries = [];
    this.patch({ phase: "loading", prepared: 0, rows: 0, error: "", added: [], removed: [], targetFields: [] });
    let rows = 0, publishedAt = 0;
    let targetFields: string[] = [];
    const added = new Set<string>(), removed = new Set<string>();
    // Reuse repeated field arrays across files; only metadata and revisions are retained.
    const lists = new Map<string, string[]>();
    const intern = (list: string[]) => { const key = JSON.stringify(list); const found = lists.get(key); if (found) return found; lists.set(key, list); return list; };
    try {
      if (!this.issues.length || this.issues.length > 50000) throw new Error("转换范围须为 1–50000 个文件");
      for await (const { item: issue, value: plan } of readWindow(this.issues, issue => this.plan(issue.fileId, this.reference), () => generation === this.generation, this.concurrency)) {
        if (generation !== this.generation) return;
        if (plan.revision !== issue.revision) throw new Error(`${issue.fileName}：文件已变化，请重新检查后转换`);
        if (this.entries.length && JSON.stringify(plan.targetFields) !== JSON.stringify(targetFields)) throw new Error("目标模板已变化，请重新检查");
        for (const field of plan.addedFields) added.add(field);
        for (const field of plan.removedFields) removed.add(field);
        this.entries.push({ issue, plan: { ...plan, currentFields: intern(plan.currentFields), targetFields: intern(plan.targetFields), addedFields: intern(plan.addedFields), removedFields: intern(plan.removedFields) } });
        rows += plan.rows; targetFields = intern(plan.targetFields);
        if (Date.now() - publishedAt >= 100 || this.entries.length === this.issues.length) {
          this.patch({ prepared: this.entries.length, rows, added: [...added], removed: [...removed], targetFields, current: issue.fileName });
          publishedAt = Date.now();
        }
      }
      if (generation === this.generation) this.patch({ phase: "confirm", current: "" });
    } catch (error) { if (generation === this.generation) this.patch({ phase: "error", prepared: this.entries.length, rows, added: [...added], removed: [...removed], targetFields, error: errorText(error) }); }
  }
  async confirm() {
    if (this.state.phase !== "confirm") return;
    const generation = this.generation;
    this.patch({ phase: "running", error: "" });
    const results: Result[] = [];
    let current = "", publishedAt = 0;
    const progress = () => { publishedAt = Date.now(); this.patch({ current, completed: results.length, results: [...results] }); };
    try {
      const control = {
        stopped: () => this.stopRequested || generation !== this.generation,
        started: (index: number) => {
          current = this.entries[index].issue.fileName;
          if (Date.now() - publishedAt >= 100) progress();
        },
        completed: (index: number, result: { backup: string }) => {
          if (generation !== this.generation) return;
          const { issue } = this.entries[index];
          results.push({ fileId: issue.fileId, name: issue.fileName, backup: result.backup });
        },
      };
      if (this.repairBatch && this.entries.length > 1) {
        await this.repairBatch(this.entries.map(({ issue, plan }) => ({ fileId: issue.fileId, plan })), this.reference, control);
      } else {
        for (const [index, { issue, plan }] of this.entries.entries()) {
          if (control.stopped()) break;
          control.started(index);
          // Native repair rechecks this exact revision under its write lock and backs up before replacing.
          control.completed(index, await this.repair(issue.fileId, this.reference, plan));
        }
      }
      if (generation === this.generation) {
        current = ""; progress();
        this.patch({ phase: results.length === this.state.total ? "done" : "stopped" });
      }
    } catch (error) { if (generation === this.generation) { if (error instanceof RepairBatchError) current = this.entries.find(entry => entry.issue.fileId === error.fileId)?.issue.fileName ?? current; progress(); this.patch({ phase: "error", error: `${current}：${errorText(error)}` }); } }
  }
}
