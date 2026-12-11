import { readWindow } from "../../lib/read-window";
import { errorText } from "../../lib/errors";
import type { FileItem, TemplateRef } from "../../lib/contracts";
import defaults from "../../../config/defaults.json";

export type CheckOptions = { templateFormat?: boolean; overlaps: boolean; singleRecord: boolean; minDuration: number; maxDuration: number; maxIssues: number };
export const maxCheckIssues = 50000;
export const defaultCheckOptions: CheckOptions = { overlaps: true, singleRecord: true, minDuration: 0.1, maxDuration: 10, maxIssues: defaults.annotationChecks.maxIssues };
export type CheckIssue = { kind?: string | null; row: number | null; severity: "error" | "warning"; message: string };
export type CheckReport = { revision: string; rows: number; issues: CheckIssue[]; issueCount: number; errors: number; warnings: number };
export type CheckResult = CheckIssue & { fileId: string; fileName: string; ordinal?: number; revision: string };
export type CheckFile = (fileId: string, template: TemplateRef, options: CheckOptions) => Promise<CheckReport>;
type Snapshot = {
  phase: "idle" | "running" | "ready" | "cancelled" | "error";
  scanned: number; total: number; rows: number; emptyFiles: number;
  repairTargets: CheckResult[];
  issues: CheckResult[]; issueCount: number; errors: number; warnings: number; error: string;
};
const initial = (): Snapshot => ({ phase: "idle", scanned: 0, total: 0, rows: 0, emptyFiles: 0, repairTargets: [], issues: [], issueCount: 0, errors: 0, warnings: 0, error: "" });
/** Bounded read-ahead; source order, result budgets and stale-response isolation are preserved. */
export class ChecksSession {
  private version = 0;
  private state = initial();
  private listeners = new Set<() => void>();
  constructor(private check: CheckFile, private concurrency: () => number = () => 4) {}
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private publish(state: Snapshot) { this.state = state; this.listeners.forEach(fn => fn()); }
  cancel = () => { this.version++; if (this.state.phase === "running") this.publish({ ...this.state, phase: "cancelled" }); };
  dispose = () => { this.version++; this.listeners.clear(); };
  async run(files: readonly FileItem[], template: TemplateRef, options: CheckOptions) {
    this.cancel();
    const version = this.version;
    if (!files.length || files.length > 50000 || !Number.isFinite(options.minDuration) ||
      !Number.isFinite(options.maxDuration) || options.minDuration < 0 || options.maxDuration <= options.minDuration || options.maxDuration > 86400) {
      this.publish({ ...this.state, phase: "error", error: "检查范围须为 1–50000 个文件，时长范围须有效且不超过 86400 秒" }); return;
    }
    if (!Number.isInteger(options.maxIssues) || options.maxIssues < 1 || options.maxIssues > maxCheckIssues) {
      this.publish({ ...this.state, phase: "error", error: "结果保留上限须为 1–50000 的整数" }); return;
    }
    const input = [...files], settings = { ...options }, reference = { ...template };
    let next: Snapshot = { ...initial(), phase: "running", total: input.length };
    const retained: CheckResult[] = [];
    const repairs = new Map<string, CheckResult>();
    const publish = () => this.publish({ ...next, issues: [...retained], repairTargets: [...repairs.values()] });
    this.publish(next);
    let publishedAt = Date.now();
    const read = async (file: FileItem): Promise<CheckReport> => {
      try { return await this.check(file.id, reference, { ...settings, maxIssues: Math.max(1, settings.maxIssues - retained.length) }); }
      catch (error) {
        return { revision: "", rows: 0, issues: [{ row: null, severity: "error", message: errorText(error) }], issueCount: 1, errors: 1, warnings: 0 };
      }
    };
    for await (const { item: file, value: report } of readWindow(input, read, () => version === this.version, this.concurrency)) {
      if (version !== this.version) return;
      // The native checker puts the file-level format issue first, even with a one-item budget.
      const formatIssue = report.issues.find(issue => issue.kind === "template-format");
      if (settings.templateFormat && formatIssue) repairs.set(file.id, { ...formatIssue, fileId: file.id, fileName: file.name, ordinal: file.ordinal, revision: report.revision });
      retained.push(...report.issues.slice(0, settings.maxIssues - retained.length).map(issue => ({ ...issue, fileId: file.id, fileName: file.name, ordinal: file.ordinal, revision: report.revision })));
      next = {
        ...next, scanned: next.scanned + 1, rows: next.rows + report.rows,
        emptyFiles: next.emptyFiles + (report.rows === 0 && report.errors === 0 ? 1 : 0),
        errors: next.errors + report.errors, warnings: next.warnings + report.warnings,
        issueCount: next.issueCount + report.issueCount,
      };
      if (Date.now() - publishedAt >= 50 || next.scanned === next.total) {
        publish(); publishedAt = Date.now();
      }
    }
    if (version !== this.version) return;
    next = { ...next, phase: "ready" };
    publish();
  }
}
