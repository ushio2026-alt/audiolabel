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
 let finish!: (value:RepairPlan)=>void;
 const planning=vi.fn(()=>new Promise<RepairPlan>(resolve=>{finish=resolve;})), repair=vi.fn();
 const session=new RepairSession(issues,reference,planning,repair);
 const preparing=session.prepare();session.dispose();finish(plan("a"));await preparing;await session.confirm();
 expect(planning).toHaveBeenCalledTimes(1);expect(repair).not.toHaveBeenCalled();
});
it("scope disposal during a write prevents the next file from being converted", async () => {
 let finish!: (value:{backup:string})=>void;
 const repair=vi.fn(()=>new Promise<{backup:string}>(resolve=>{finish=resolve;}));
 const session=new RepairSession(issues,reference,adapter,repair);await session.prepare();const run=session.confirm();session.dispose();finish({backup:"/a.backup"});await run;
 expect(repair).toHaveBeenCalledTimes(1);
});
