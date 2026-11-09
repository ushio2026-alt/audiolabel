import { expect, it, vi } from "vitest";
import { ChecksSession, defaultCheckOptions, type CheckReport, type CheckFile } from "./checks-session";
const files = [{ id: "a", name: "A", path: "/a", sourceId: "local" }, { id: "b", name: "B", path: "/b", sourceId: "local" }];
const template = { id: "test", revision: 1 };
const report = (): CheckReport => ({ revision: "r1", rows: 1, issues: [{ row: 0, severity: "warning", message: "short" }], issueCount: 1, errors: 0, warnings: 1 });
it("aggregates read failures and row issues without writing or stopping at the first failure", async () => {
  const check = vi.fn().mockRejectedValueOnce(new Error("invalid csv")).mockResolvedValueOnce(report());
  const s = new ChecksSession(check);
  await s.run(files, template, defaultCheckOptions);
  expect(s.getSnapshot()).toMatchObject({ phase: "ready", scanned: 2, errors: 1, warnings: 1, issues: [{ fileId: "a", row: null }, { fileId: "b", row: 0, revision: "r1" }] });
});
it("cancel and disposal discard late results and never request the next file", async () => {
  const resolves: ((r: CheckReport) => void)[] = [];
  const check = vi.fn(() => new Promise<CheckReport>(r => { resolves.push(r); }));
  const s = new ChecksSession(check);
  const run = s.run(files, template, defaultCheckOptions);
  s.cancel(); resolves.splice(0).forEach(resolve => resolve(report())); await run;
  expect(check).toHaveBeenCalledTimes(2);
  expect(s.getSnapshot()).toMatchObject({ phase: "cancelled", scanned: 0, issues: [] });
  const next = s.run(files, template, defaultCheckOptions);
  s.dispose(); resolves.splice(0).forEach(resolve => resolve(report())); await next;
  expect(check).toHaveBeenCalledTimes(4);
});
it("a new scan owns the result even if a cancelled request finishes later", async () => {
  let resolve!: (r: CheckReport) => void;
  const check = vi.fn().mockImplementationOnce(() => new Promise<CheckReport>(r => { resolve = r; })).mockResolvedValue(report());
  const s = new ChecksSession(check);
  const old = s.run(files, template, defaultCheckOptions);
  await s.run([files[1]], template, defaultCheckOptions);
  resolve(report()); await old;
  expect(s.getSnapshot()).toMatchObject({ phase: "ready", total: 1, scanned: 1, issues: [{ fileId: "b" }] });
});
it("bounds retained issues and rejects invalid scope/options before I/O", async () => {
  const large = report(); large.issues = Array.from({ length: 200 }, () => large.issues[0]); large.issueCount = large.warnings = 200;
  const check = vi.fn(async () => large), s = new ChecksSession(check);
  await s.run(Array.from({ length: 8 }, (_, i) => ({ ...files[0], id: String(i) })), template, defaultCheckOptions);
  expect(s.getSnapshot().issues).toHaveLength(1000);
  expect(s.getSnapshot().issueCount).toBe(1600);
  await s.run(files, template, { ...defaultCheckOptions, maxDuration: NaN });
  expect(check).toHaveBeenCalledTimes(8);
  expect(s.getSnapshot().phase).toBe("error");
});
it("retains more than 1000 when configured, passes the remaining budget and keeps earlier snapshots immutable", async () => {
  const full = report(); full.issues = Array.from({ length: 900 }, (_, row) => ({ ...full.issues[0], row }));
  full.issueCount = full.warnings = 900;
  const check = vi.fn<CheckFile>(async () => full), session = new ChecksSession(check);
  const initial = session.getSnapshot();
  await session.run(files, template, { ...defaultCheckOptions, maxIssues: 1600 });
  const snapshot = session.getSnapshot();
  expect(snapshot.issues).toHaveLength(1600);
  expect(snapshot.issueCount).toBe(1800);
  expect(check.mock.calls.map(call => call[2].maxIssues)).toEqual([1600, 1600]);
  expect(initial.issues).toEqual([]);
  await session.run([files[0]], template, { ...defaultCheckOptions, maxIssues: 1 });
  expect(session.getSnapshot().issues).toHaveLength(1);
  expect(snapshot.issues).toHaveLength(1600);
});
it.each([0, 50001, 1.5, NaN])("rejects invalid result limit %s before file reads", async maxIssues => {
  const check = vi.fn(), session = new ChecksSession(check);
  await session.run(files, template, { ...defaultCheckOptions, maxIssues });
  expect(check).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ phase: "error", error: "结果保留上限须为 1–50000 的整数" });
});
it("retains all format conversion targets even when displayed issues are capped", async () => {
 const check = vi.fn(async (): Promise<CheckReport> => ({revision:"r1",rows:1,issues:[{kind:"template-format",row:null,severity:"warning",message:"format"}],issueCount:1,errors:0,warnings:1}));
 const session = new ChecksSession(check);
 await session.run(files,template,{...defaultCheckOptions,templateFormat:true,maxIssues:1});
 expect(session.getSnapshot().issues).toHaveLength(1);
 expect(session.getSnapshot().repairTargets.map(issue=>issue.fileId)).toEqual(["a","b"]);
 expect(check.mock.calls).toHaveLength(2);
});
it("keeps a bounded read window so one slow file does not serialize the scan", async () => {
  const pending: ((r: CheckReport) => void)[] = [];
  const check = vi.fn(() => new Promise<CheckReport>(resolve => pending.push(resolve)));
  const session = new ChecksSession(check);
  const run = session.run(Array.from({length: 20}, (_, i) => ({...files[0], id: String(i)})), template, defaultCheckOptions);
  try { expect(check.mock.calls.length).toBeGreaterThan(1); expect(check.mock.calls.length).toBeLessThanOrEqual(4); }
  finally { session.cancel(); pending.forEach(resolve => resolve(report())); await run; }
  expect(session.getSnapshot().scanned).toBe(0);
});
it.each([1, 2, 4, 8, 16, 32])("uses configured concurrency %s for checks while preserving source order and result limits", async concurrency => {
  vi.useFakeTimers();
  try {
    let active = 0, peak = 0;
    const check: CheckFile = async () => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 10)); active--; return report();
    };
    const session = new ChecksSession(check, () => concurrency), start = Date.now();
    const input = Array.from({length:100}, (_, i) => ({...files[0],id:String(i)}));
    const run = session.run(input, template, {...defaultCheckOptions,maxIssues:7});
    await vi.runAllTimersAsync(); await run;
    expect(Date.now() - start).toBe(Math.ceil(100 / concurrency) * 10);
    expect(peak).toBe(concurrency);
    expect(session.getSnapshot().scanned).toBe(100);
    expect(session.getSnapshot().issues.map(issue => issue.fileId)).toEqual(input.slice(0,7).map(file => file.id));
  } finally { vi.useRealTimers(); }
});
