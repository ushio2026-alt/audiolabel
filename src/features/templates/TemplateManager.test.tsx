// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { client } from "../../lib/desktop";
import { TooltipProvider } from "../../components/ui/controls";
import { TemplateManager } from "./TemplateManager";
import { parseTemplate } from "./template-model";
import { notify } from "../notifications/notifications";
vi.mock("../notifications/notifications", async (original) => ({ ...await original<object>(), notify: vi.fn(), useNotice: (message: string) => { if (message) notify("error", message, "template-migration-error"); } }));
beforeEach(() => vi.clearAllMocks());
const radio = (name: string) => [...document.querySelectorAll<HTMLLabelElement>(".template-field-properties label")]
  .find(label => label.textContent === name)?.querySelector<HTMLButtonElement>('[role="radio"]')!;
const toggle = (name: string) => document.querySelector<HTMLButtonElement>(
  `.template-field-properties [role="switch"][aria-label="${name}"]`,
)!;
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
    await act(async () => toggle("显示标签").click());
    await act(async () => button("应用到工作区").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].ui!.groups[0].items[0].showLabel).toBe(false);
    expect(apply).toHaveBeenCalledWith({ id: active.id, revision: 2 });
    expect(notify).toHaveBeenCalledWith("error", expect.stringContaining("应用未完成"), "template-manager-error");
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
    await act(async () => toggle("显示标签").click());
    await act(async () => button("应用到工作区").click());
    expect(notify).toHaveBeenCalledWith("error", "Fixture save conflict", "template-manager-error");
    expect(document.querySelector(".template-manager [role=alert]")).toBeNull();
    expect(toggle("显示标签").getAttribute("aria-checked")).toBe("false");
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
    await act(async () => toggle("显示标签").click());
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
  expect(notify).toHaveBeenCalledWith("error", expect.stringContaining("已回退"), "template-migration-error");
  expect([...document.querySelectorAll<HTMLInputElement>('input')].some(i=>i.value==='word')).toBe(true);
  await act(async()=>button('重新检查并重试').click());expect(plan).toHaveBeenCalledTimes(2);expect(apply).toHaveBeenCalledTimes(1);
  await act(async()=>button('确认备份并同步').click());expect(apply).toHaveBeenCalledTimes(2);expect(save).not.toHaveBeenCalled();
 } finally {await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});

it("updates the live form when a field default changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw);
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} client={{ ...client, listTemplates: async () => [active] }} onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    const input = host.querySelector<HTMLInputElement>(".template-default input") ?? document.querySelector<HTMLInputElement>(".template-default input")!;
    expect(input).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "updated default");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelector<HTMLInputElement>('.template-live-preview input[aria-label="标注词"]')?.value).toBe("updated default");
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("opens the saved library instead of resurrecting a deleted unbound fallback", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw), saved = { ...active, revision: 7, presentation: { primaryField: "speaker_type" } };
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} templateBound={false}
      client={{ ...client, listTemplates: async () => [saved] }} onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    expect(document.querySelector('[aria-label="模板修订"]')?.textContent).toContain("r7");
    await act(async () => button("模板设置").click());
    expect(document.querySelector('[aria-label="绘图区标签字段"]')?.textContent).toContain("说话人");
    expect(document.querySelector('.template-manager .dialog-heading')?.textContent).toContain("未打开工作区");
    expect(button("应用到工作区").disabled).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("keeps the template inspector and label choice after saving without binding the workspace", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const active = parseTemplate(raw), apply = vi.fn(async () => true);
  const save = vi.fn(async (template: typeof active) => ({ ...template, revision: 2 }));
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} templateBound={false}
      client={{ ...client, listTemplates: async () => [active], saveTemplate: save }} workspace="new workspace" onApply={apply} onClose={() => {}} /></TooltipProvider>));
    await act(async () => button("模板设置").click());
    const name = document.querySelector<HTMLInputElement>('.template-field-properties input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Renamed template");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("保存新修订").click());
    expect(document.querySelector('.template-settings-select')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector<HTMLInputElement>('.template-field-properties input')?.value).toBe('Renamed template');
    expect(document.querySelector('[aria-label="绘图区标签字段"]')).not.toBeNull();
    expect(document.querySelector('.dialog-heading')?.textContent).toContain('未选择模板');
    expect(apply).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("keeps the next empty suggestion line editable and saves the completed suggestions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), active = parseTemplate(raw);
  active.ui!.groups[0].items[0].widget = "combobox";
  const save = vi.fn(async (template: typeof active) => ({ ...template, revision: 2 }));
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} workspace="fixture"
      client={{ ...client, listTemplates: async () => [active], saveTemplate: save }}
      onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="建议词"]')!;
    const type = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await type("甲\n");
    expect(input.value).toBe("甲\n");
    await type("甲\n乙\n");
    await act(async () => button("保存新修订").click());
    expect(save.mock.calls[0][0].fields[0].suggestions).toEqual(["甲", "乙"]);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("preserves the custom width when the label is hidden or moved above the field", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const active = parseTemplate(raw);
  active.ui!.groups[0].items[0].labelWidth = 152;
  const width = () => document.querySelector<HTMLInputElement>('[aria-label="字段标签宽度（px）"]');
  const placement = () => document.querySelector('[aria-label="字段标签布局"]');
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} workspace="fixture"
      client={{ ...client, listTemplates: async () => [active] }}
      onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    expect(width()?.value).toBe("152");
    expect(document.querySelector('[aria-label="字段占用空间"]')).toBeNull();
    await act(async () => toggle("显示标签").click());
    expect(placement()).toBeNull();
    expect(width()).toBeNull();
    expect(document.querySelector('.template-live-preview [data-selected="true"] .template-field-label')).toBeNull();
    await act(async () => toggle("显示标签").click());
    await act(async () => radio("上方").click());
    expect(width()).toBeNull();
    await act(async () => radio("左侧").click());
    expect(width()?.value).toBe("152");
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("keeps the form checkbox while editing its default and group visibility in the inspector", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const active = parseTemplate(raw);
  const save = vi.fn(async (template: typeof active) => ({ ...template, revision: 2 }));
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} workspace="fixture"
      client={{ ...client, listTemplates: async () => [active], saveTemplate: save }}
      onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    await act(async () => button("声音特征").click());
    await act(async () => toggle("显示分组标题").click());
    expect(document.querySelector(".template-live-preview h3")?.textContent).toBe("声音特征");
    await act(async () => button("包含其他人声").click());
    expect(document.querySelector('[aria-label="字段占用空间"]')).toBeTruthy();
    await act(async () => toggle("必填").click());
    await act(async () => radio("是").click());
    const control = document.querySelector('.template-live-preview [role="checkbox"][aria-label="包含其他人声"]');
    expect(control?.getAttribute("aria-checked")).toBe("true");
    await act(async () => button("保存新修订").click());
    const saved = save.mock.calls[0][0];
    expect(saved.ui!.groups[1].showHeading).toBe(true);
    expect(saved.ui!.groups[1].items[0].widget).toBe("checkbox");
    expect(saved.fields.find(f => f.key === "mixed_voice")).toMatchObject({ required: true, default: "yes" });
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("can delete old revisions while the newest revision is applied", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const old = { ...parseTemplate(raw), revision: 1 };
  const newer = { ...old, revision: 2 }, other = { ...old, revision: 3 };
  const active = { ...old, revision: 4 };
  const removeBatch = vi.fn(async () => [active, other]);
  const adapter = { ...client, listTemplates: async () => [old, newer, active, other],
    templateUsage: async () => ({ protected: [other], bindings: [old, other], token: "confirmed" }),
    deleteTemplate: removeBatch };
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} workspace="fixture"
      client={adapter} onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    const remove = document.querySelector<HTMLButtonElement>('.template-manager button[aria-label*="删除"][aria-label*="修订"]');
    expect(remove).toBeTruthy();
    expect(remove!.disabled).toBe(false);
    await act(async () => remove!.click());
    const available = document.querySelectorAll<HTMLButtonElement>('.revision-row [role="checkbox"]:not(:disabled)');
    expect(available).toHaveLength(2);
    expect(button("清空选择").disabled).toBe(true);
    await act(async () => available[0].click());
    expect(button("清空选择").disabled).toBe(false);
    await act(async () => button("清空选择").click());
    expect(button("清空选择").disabled).toBe(true);
    expect(button("删除所选（0）").disabled).toBe(true);
    await act(async () => button("全选旧修订").click());
    expect(button("删除所选（2）").disabled).toBe(true);
    const confirm = () => document.querySelector<HTMLButtonElement>('.revision-deletion .dialog-body > label [role="checkbox"]')!;
    await act(async () => confirm().click());
    await act(async () => available[0].click());
    expect(button("删除所选（1）").disabled).toBe(true);
    await act(async () => available[0].click());
    await act(async () => confirm().click());
    await act(async () => button("删除所选（2）").click());
    expect(removeBatch).toHaveBeenCalledTimes(1);
    expect(removeBatch).toHaveBeenCalledWith([{ id: old.id, revision: 2 }, { id: old.id, revision: 1 }], "confirmed");
    expect(document.querySelector(".revision-deletion")).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("keeps the selected field and its edits when removing another field from the list and deleting an old revision", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const old = { ...parseTemplate(raw), revision: 1 };
  const active = { ...old, revision: 2 };
  const save = vi.fn(async (template: typeof old) => ({ ...template, revision: 3 }));
  const adapter = { ...client, listTemplates: async () => [old, active], saveTemplate: save,
    templateUsage: async () => ({ protected: [active], bindings: [active], token: "fixture" }),
    deleteTemplate: vi.fn(async () => [active]) };
  try {
    await act(async () => root.render(<TooltipProvider><TemplateManager active={active} workspace="fixture"
      client={adapter} onApply={async () => true} onClose={() => {}} /></TooltipProvider>));
    await act(async () => toggle("显示标签").click());
    const row = document.querySelector<HTMLElement>('[data-drop-field="speaker_type"]')!;
    await act(async () => row.querySelector<HTMLButtonElement>('button[aria-label^="移除字段"]')!.click());
    expect(document.querySelector('[data-drop-field="speaker_type"]')).toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="删除模板修订"]')!.click());
    await act(async () => button("全选旧修订").click());
    await act(async () => button("删除所选（1）").click());
    expect(adapter.deleteTemplate).toHaveBeenCalledWith([{ id: old.id, revision: 1 }], undefined);
    expect(toggle("显示标签").getAttribute("aria-checked")).toBe("false");
    await act(async () => button("保存新修订").click());
    expect(save.mock.calls[0][0].fields.some(f => f.key === "speaker_type")).toBe(false);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
