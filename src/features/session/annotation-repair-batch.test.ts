import { expect, it, vi } from "vitest";
import { AnnotationSession } from "./annotation-session";
import { RepairSession } from "../checks/repair-session";
import { client } from "../../lib/desktop";
import type { DesktopClient, RepairPlan } from "../../lib/contracts";

it("coalesces large-workspace conversion updates while retaining every committed backup and save event", async () => {
  const files = Array.from({ length: 32000 }, (_, index) => ({ id: `file-${index}`, name: `${index}.wav`, path: `/${index}.wav`, sourceId: "test", summary: { rows: 0, duration: 1, error: null } }));
  const adapter: DesktopClient = { ...client,
    repairAnnotationFormat: vi.fn(async id => ({ document: { fields: ["start_sec"], rows: [{ start_sec: "1" }], revision: `new-${id}` }, backup: `/${id}.backup`, warnings: [] })),
  };
  const annotations = new AnnotationSession(adapter);
  await annotations.initialize(); await annotations.activateFiles(files);
  const template = annotations.getSnapshot().boot!.template;
  const reference = { id: template.id, revision: template.revision ?? 1 };
  const plan = (id: string): RepairPlan => ({ path: `/${id}.txt`, format: "txt", rows: 1, revision: id, currentFields: [], targetFields: ["start_sec"], addedFields: ["start_sec"], removedFields: [] });
  const issues = files.slice(0, 100).map(file => ({ fileId: file.id, fileName: file.name, revision: file.id, row: null, severity: "warning" as const, message: "mismatch" }));
  const batch = new RepairSession(issues, reference, async id => plan(id), (id, ref, value) => annotations.repairFormat(id, ref, value), () => 4,
    (entries, ref, control) => annotations.repairFormats(entries, ref, control));
  await batch.prepare();
  const notify = vi.fn(), saved = vi.fn(); annotations.subscribe(notify); annotations.onSaved(saved);
  const start = performance.now(); await batch.confirm(); const elapsed = performance.now() - start;
  expect(batch.getSnapshot()).toMatchObject({ phase: "done", completed: 100 });
  expect(batch.getSnapshot().results).toHaveLength(100);
  expect(saved).toHaveBeenCalledTimes(100);
  expect(annotations.getSnapshot().counts["file-99"]).toBe(1);
  expect(notify.mock.calls.length).toBeLessThanOrEqual(Math.ceil(elapsed / 500) + 4);
});

it.each(["stop", "failure"])("flushes committed files on %s and never starts another write", async mode => {
  const boot = await client.bootstrap();
  const reference = { id: boot.template.id, revision: boot.template.revision ?? 1 };
  const files = ["a", "b", "c"].map(id => ({ id, name: `${id}.wav`, path: `/${id}.wav`, sourceId: "test" }));
  const plan: RepairPlan = { path: "/fixture.txt", format: "txt", rows: 1, revision: "old", currentFields: [], targetFields: [], addedFields: [], removedFields: [] };
  let finish!: () => void;
  const repair = vi.fn(async (id: string) => {
    if (id === "a") await new Promise<void>(resolve => { finish = resolve; });
    if (id === "b") throw new Error("disk full");
    return { document: { fields: [], rows: [{ note: "new" }], revision: id }, warnings: ["index warning"], backup: `/${id}.backup` };
  });
  const annotations = new AnnotationSession({ ...client, repairAnnotationFormat: repair });
  await annotations.initialize(); await annotations.activateFiles(files);
  const completed = vi.fn(), saved = vi.fn(); annotations.onSaved(saved);
  let stopped = false;
  const run = annotations.repairFormats(files.map(file => ({ fileId: file.id, plan })), reference, { stopped: () => stopped, started: () => {}, completed });
  expect(annotations.getSnapshot().phase).toBe("saving");
  expect((await annotations.activateFiles([])).ok).toBe(false);
  if (mode === "stop") stopped = true;
  finish();
  if (mode === "failure") await expect(run).rejects.toThrow("disk full"); else await run;
  expect(repair.mock.calls.map(([id]) => id)).toEqual(mode === "stop" ? ["a"] : ["a", "b"]);
  expect(completed).toHaveBeenCalledExactlyOnceWith(0, { backup: "/a.backup" });
  expect(saved).toHaveBeenCalledExactlyOnceWith({ fileId: "a", added: 0 });
  expect(annotations.getSnapshot()).toMatchObject({ phase: "idle", counts: { a: 1, b: 0, c: 0 }, notice: "index warning" });
});

it("publishes bounded progress during slow conversion and preserves audit order", async () => {
  vi.useFakeTimers();
  try {
    const files = Array.from({length: 60}, (_, i) => ({ id: String(i), name: `${i}.wav`, path: `/${i}.wav`, sourceId: "test" }));
    const adapter: DesktopClient = { ...client, repairAnnotationFormat: async id => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return { document: { fields: [], rows: [], revision: id }, backup: `/${id}.backup`, warnings: [],
        activityDelta: { id: Number(id), fileId: id, fileName: `${id}.wav`, path: `/${id}.txt`, action: "repair", time: "now", rows: 0 } };
    } };
    const annotations = new AnnotationSession(adapter); await annotations.initialize(); await annotations.activateFiles(files);
    const boot = annotations.getSnapshot().boot!;
    const plan: RepairPlan = { path: "/fixture.txt", format: "txt", rows: 0, revision: "old", currentFields: [], targetFields: [], addedFields: [], removedFields: [] };
    const updates: number[] = []; annotations.subscribe(() => updates.push(annotations.getSnapshot().documentVersion));
    const run = annotations.repairFormats(files.map(file => ({fileId:file.id,plan})), {id:boot.template.id, revision:boot.template.revision ?? 1}, {stopped:()=>false, started:()=>{}, completed:()=>{}});
    await vi.advanceTimersByTimeAsync(500);
    expect(annotations.getSnapshot().documentVersion).toBe(25);
    expect(annotations.getSnapshot().phase).toBe("saving");
    await vi.runAllTimersAsync(); await run;
    expect(updates).toEqual([0,25,50,60,60]);
    expect(annotations.getSnapshot().activity.slice(0,60).map(entry=>entry.id)).toEqual(Array.from({length:60},(_,i)=>59-i));
  } finally {vi.useRealTimers();}
});

it("uses native chunks of at most 64 and deduplicates streamed/final results", async () => {
  const files = Array.from({ length: 150 }, (_, i) => ({ id: `f${i}`, name: `${i}.wav`, path: `/${i}.wav`, sourceId: "test" }));
  const plan: RepairPlan = { path: "/fixture.txt", format: "txt", rows: 1, revision: "old", currentFields: [], targetFields: [], addedFields: [], removedFields: [] };
  const batch = vi.fn<NonNullable<DesktopClient["repairAnnotationBatch"]>>(async (entries, _ref, _active, progress) => {
    expect(entries.every(entry => entry.expectedRevision === "old")).toBe(true);
    const results = entries.map(entry => ({ fileId: entry.fileId, rows: 1, backup: `/${entry.fileId}.backup`, warnings: [] }));
    progress(results.slice(0, 5)); progress(results.slice(0, 10));
    return { results, stopped: false };
  });
  const single = vi.fn();
  const annotations = new AnnotationSession({ ...client, repairAnnotationBatch: batch, repairAnnotationFormat: single });
  await annotations.initialize(); await annotations.activateFiles(files);
  const template = annotations.getSnapshot().boot!.template;
  const completed = vi.fn(), saved = vi.fn(); annotations.onSaved(saved);
  await annotations.repairFormats(files.map(file => ({ fileId: file.id, plan })), { id: template.id, revision: template.revision ?? 1 }, { stopped: () => false, started: () => {}, completed });
  expect(vi.mocked(batch).mock.calls.map(([entries]) => entries.length)).toEqual([64, 64, 22]);
  expect(single).not.toHaveBeenCalled(); expect(completed).toHaveBeenCalledTimes(150); expect(saved).toHaveBeenCalledTimes(150);
  expect(annotations.getSnapshot()).toMatchObject({ phase: "idle", documentVersion: 150, counts: { f0: 1, f149: 1 } });
});

it.each(["failure", "stop"])("retains partial native outcomes and stops subsequent chunks on %s", async mode => {
  vi.useFakeTimers();
  try {
    const files = Array.from({ length: 100 }, (_, i) => ({ id: `f${i}`, name: `${i}.wav`, path: `/${i}.wav`, sourceId: "test" }));
    const plan: RepairPlan = { path: "/fixture.txt", format: "txt", rows: 1, revision: "old", currentFields: [], targetFields: [], addedFields: [], removedFields: [] };
    let stopped = false;
    const batch = vi.fn<NonNullable<DesktopClient["repairAnnotationBatch"]>>(async (entries, _ref, _active, progress, signal) => {
      const result = { fileId: entries[0].fileId, rows: 1, backup: "/original.backup", warnings: [] };
      progress([result]);
      if (mode === "stop") {
        stopped = true;
        await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      }
      return { results: [result], stopped: mode === "stop", ...(mode === "failure" ? { error: { code: "Conflict", message: "changed externally" }, failedFileId: entries[1].fileId } : {}) };
    });
    const annotations = new AnnotationSession({ ...client, repairAnnotationBatch: batch });
    await annotations.initialize(); await annotations.activateFiles(files);
    const template = annotations.getSnapshot().boot!.template;
    const saved = vi.fn(), completed = vi.fn(); annotations.onSaved(saved);
    const run = annotations.repairFormats(files.map(file => ({ fileId: file.id, plan })), { id: template.id, revision: template.revision ?? 1 }, { stopped: () => stopped, started: () => {}, completed });
    const checked = mode === "failure" ? expect(run).rejects.toMatchObject({ fileId: "f1", code: "Conflict", message: "changed externally" }) : run;
    await vi.advanceTimersByTimeAsync(100); await checked;
    expect(batch).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledExactlyOnceWith({ fileId: "f0", added: 0 });
    expect(completed).toHaveBeenCalledExactlyOnceWith(0, { backup: "/original.backup" });
    expect(annotations.getSnapshot()).toMatchObject({ phase: "idle", documentVersion: 1, counts: { f0: 1, f1: 0 } });
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
