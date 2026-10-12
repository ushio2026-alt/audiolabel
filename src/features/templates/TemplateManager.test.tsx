// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { client } from "../../lib/desktop";
import { TooltipProvider } from "../../components/ui/controls";
import { TemplateManager } from "./TemplateManager";
import { parseTemplate } from "./template-model";
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.endsWith(name))!;

it("saves edited layout before applying the persisted revision and reuses it after an apply failure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw);
  const save = vi.fn(async (template: typeof active) => ({ ...template, revision: 2 }));
  const apply = vi.fn(async () => true).mockResolvedValueOnce(false);
  const adapter = { ...client, listTemplates: async () => [active], saveTemplate: save };
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} client={adapter} workspace="fixture" onApply={apply} onClose={() => {}} /></TooltipProvider>));
    await act(async () => document.querySelector<HTMLButtonElement>(".template-property-section .checkbox")!.click());
    await act(async () => button("应用到工作区").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].ui!.groups[0].items[0].showLabel).toBe(false);
    expect(apply).toHaveBeenCalledWith({ id: active.id, revision: 2 });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("应用未完成");
    await act(async () => button("应用到工作区").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(2);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("retains the layout draft and does not apply when saving fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw), apply = vi.fn(async () => true);
  const save = vi.fn(async () => { throw new Error("Fixture save conflict"); });
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} client={{ ...client, listTemplates: async () => [active], saveTemplate: save }} workspace="fixture" onApply={apply} onClose={() => {}} /></TooltipProvider>));
    await act(async () => document.querySelector<HTMLButtonElement>(".template-property-section .checkbox")!.click());
    await act(async () => button("应用到工作区").click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Fixture save conflict");
    expect(document.querySelector(".template-property-section .checkbox")?.getAttribute("aria-checked")).toBe("false");
    expect(apply).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("creates a new revision from an older selection while checking the observed library head", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw), latest = { ...active, revision: 5 }, apply = vi.fn(async () => true);
  const save = vi.fn(async (template: typeof active, expected: number) => {
    expect(expected).toBe(5);
    return { ...template, revision: 6 };
  });
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} client={{ ...client, listTemplates: async () => [active, latest], saveTemplate: save }} workspace="fixture" onApply={apply} onClose={() => {}} /></TooltipProvider>));
    await act(async () => document.querySelector<HTMLButtonElement>(".template-property-section .checkbox")!.click());
    await act(async () => button("应用到工作区").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ id: active.id, revision: 6 });
    expect(active.ui!.groups[0].items[0].showLabel).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('keeps a renamed key draft until atomic apply succeeds, requires confirmation and preserves it after rollback',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const active=parseTemplate(raw);let serial=0;
 const plan=vi.fn(async(request:import('../../lib/contracts').TemplateMigrationRequest)=>({id:`plan-${++serial}`,renames:[{from:'wake_word',to:'word'}],files:400,backupBytes:4096,stagedBytes:4096,unmappedOld:[],unmappedNew:[],template:{...request.candidate!,revision:2}}));
 const apply=vi.fn(async()=>({template:{...active,revision:2},config:(await client.bootstrap()).config,document:null,documentError:null})).mockRejectedValueOnce({code:'MigrationRolledBack',message:'已回退，草稿保留'});
 const save=vi.fn();
 try {
  await act(async()=>root.render(<TooltipProvider><TemplateManager active={active} client={{...client,listTemplates:async()=>[active],saveTemplate:save}} workspace="fixture" onApply={async()=>true} migration={{plan,apply,status:async()=>null,recover:async()=>({template:active,config:(await client.bootstrap()).config,document:null,documentError:null})}} onClose={()=>{}}/></TooltipProvider>));
  const key=[...document.querySelectorAll<HTMLInputElement>('input')].find(i=>i.value==='wake_word')!;
  expect(key.disabled).toBe(false);
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(key,'word');key.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>button('应用到工作区').click());
  expect(plan).toHaveBeenCalledTimes(1);expect(save).not.toHaveBeenCalled();expect(apply).not.toHaveBeenCalled();
  expect(plan.mock.calls[0][0].candidate?.fields[0]).toMatchObject({key:'word',identity:'wake_word'});
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('400');
  await act(async()=>button('确认备份并同步').click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('已回退');
  expect([...document.querySelectorAll<HTMLInputElement>('input')].some(i=>i.value==='word')).toBe(true);
  await act(async()=>button('重新检查并重试').click());expect(plan).toHaveBeenCalledTimes(2);expect(apply).toHaveBeenCalledTimes(1);
  await act(async()=>button('确认备份并同步').click());expect(apply).toHaveBeenCalledTimes(2);expect(save).not.toHaveBeenCalled();
 } finally {await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
