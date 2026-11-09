import { expect, it, vi } from "vitest";
import { RepairSession } from "./repair-session";
import type { RepairPlan } from "../../lib/contracts";
import type { CheckResult } from "./checks-session";
const reference = { id: "test", revision: 15 };
const issues: CheckResult[] = ["a", "b", "c"].map(fileId => ({ fileId, fileName: `${fileId}.wav`, revision: fileId, row: null, kind: "template-format", severity: "warning", message: "mismatch" }));
const plan = (id: string): RepairPlan => ({ path: `/${id}.txt`, revision: id, rows: 2, format: "txt", currentFields: ["old"], targetFields: ["new"], addedFields: ["new"], removedFields: ["old"] });
const adapter = async (id: string) => plan(id);
it("previews the full unique scope without writing and prevents duplicate confirmation", async () => {
 const repair = vi.fn(async () => ({ backup: "/backup" }));
 const session = new RepairSession([...issues, issues[0]], reference, adapter, repair);
 await session.prepare();
 expect(session.getSnapshot()).toMatchObject({phase:"confirm",total:3,rows:6,added:["new"],removed:["old"]});
 expect(repair).not.toHaveBeenCalled();
 await Promise.all([session.confirm(), session.confirm()]);
 expect(repair.mock.calls).toHaveLength(3);
 expect(session.getSnapshot()).toMatchObject({phase:"done",completed:3});
});
it("rejects changed revisions before offering any batch writes", async () => {
 const repair = vi.fn();
 const session = new RepairSession(issues, reference, async id => ({...plan(id), revision:"changed"}), repair);
 await session.prepare(); await session.confirm();
 expect(session.getSnapshot()).toMatchObject({phase:"error",completed:0});expect(repair).not.toHaveBeenCalled();
});
it("stops on a failed write and preserves completed backup paths", async () => {
 const repair = vi.fn().mockResolvedValueOnce({backup:"/a.backup"}).mockRejectedValueOnce(new Error("conflict"));
 const session = new RepairSession(issues, reference, adapter, repair);
 await session.prepare(); await session.confirm();
 expect(repair).toHaveBeenCalledTimes(2);
 expect(session.getSnapshot()).toMatchObject({phase:"error",completed:1,results:[{fileId:"a",backup:"/a.backup"}]});
 expect(session.getSnapshot().error).toContain("b.wav：conflict");
});
it("stops between files without abandoning a committed in-flight write", async () => {
 let finish!: (value: {backup:string}) => void;
 const repair = vi.fn(()=>new Promise<{backup:string}>(resolve=>{finish=resolve;}));
 const session = new RepairSession(issues, reference, adapter, repair);
 await session.prepare(); const run=session.confirm();session.stop();finish({backup:"/a.backup"});await run;
 expect(session.getSnapshot()).toMatchObject({phase:"stopped",completed:1});expect(repair).toHaveBeenCalledTimes(1);
});
it("disposal discards late plans and never starts more reads or writes", async () => {
 const pending: ((value:RepairPlan)=>void)[] = [];
 const planning=vi.fn(()=>new Promise<RepairPlan>(resolve=>{pending.push(resolve);})), repair=vi.fn();
 const session=new RepairSession(issues,reference,planning,repair);
 const preparing=session.prepare();session.dispose();pending.forEach(resolve => resolve(plan("a")));await preparing;await session.confirm();
 expect(planning).toHaveBeenCalledTimes(3);expect(repair).not.toHaveBeenCalled();
});
it("scope disposal during a write prevents the next file from being converted", async () => {
 let finish!: (value:{backup:string})=>void;
 const repair=vi.fn(()=>new Promise<{backup:string}>(resolve=>{finish=resolve;}));
 const session=new RepairSession(issues,reference,adapter,repair);await session.prepare();const run=session.confirm();session.dispose();finish({backup:"/a.backup"});await run;
 expect(repair).toHaveBeenCalledTimes(1);
});
it.each([1, 2, 4, 8, 16, 32])("uses configured preflight concurrency %s without parallelizing writes", async concurrency => {
 vi.useFakeTimers();
 try {
  const targets = Array.from({length:100}, (_, i) => ({...issues[0], fileId:String(i),revision:String(i)}));
  let active=0, peak=0;
  const planning = async (id:string) => { active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,10));active--;return plan(id); };
  const repair = vi.fn(async()=>({backup:"/backup"}));
  const session = new RepairSession(targets,reference,planning,repair, () => concurrency), notify=vi.fn();session.subscribe(notify);
  const start=Date.now(), run=session.prepare(); await vi.runAllTimersAsync();await run;
  expect(Date.now()-start).toBe(Math.ceil(100 / concurrency) * 10);expect(peak).toBe(concurrency);
  expect(notify.mock.calls.length).toBeLessThanOrEqual(Math.ceil((Date.now() - start) / 100) + 3);
  let writing = 0, peakWrites = 0;
  repair.mockImplementation(async () => { writing++; peakWrites = Math.max(peakWrites, writing); await new Promise(resolve => setTimeout(resolve, 1)); writing--; return {backup:"/backup"}; });
  expect(session.getSnapshot()).toMatchObject({phase:"confirm",prepared:100,rows:200});
  expect(repair).not.toHaveBeenCalled();
  const confirmed = session.confirm(); await vi.runAllTimersAsync(); await confirmed;
  expect(peakWrites).toBe(1); expect(repair).toHaveBeenCalledTimes(100);
 } finally { vi.useRealTimers(); }
});
