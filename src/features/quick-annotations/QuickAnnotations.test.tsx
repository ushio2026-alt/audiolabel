// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuickAnnotations } from "./QuickAnnotations";
import { TooltipProvider } from "../../components/ui/controls";
import config from "../../../config/defaults.json";
import type { AppConfig, Template } from "../../lib/contracts";
const template: Template = { id: "test", name: "Test", schemaVersion: 1, minimumDurationMs: 1, timePrecision: 3, fields: [] };
it("captures keys after a WebKit-style click that does not focus buttons, confirms and saves the binding", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const save = vi.fn(async (_config: AppConfig) => ({ ok: true as const }));
  try {
    act(() => root.render(<TooltipProvider><QuickAnnotations config={config as AppConfig} template={template} onSave={save} onUse={() => {}} onClose={() => {}} canUse={false}/></TooltipProvider>));
    const button = (name: string) => Array.from(host.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === name || b.textContent === name)!;
    act(() => { host.querySelector<HTMLElement>('aside')!.focus(); button('新增快捷标注').click(); button('录入快捷标注快捷键')?.click(); });
    // Creation renders separately; HTMLElement.click deliberately does not synthesize focus, as on macOS WebKit.
    act(() => button('录入快捷标注快捷键').click());
    expect(document.activeElement).toBe(button('录入快捷标注快捷键'));
    for (const code of ['KeyQ', 'KeyW', 'KeyE', 'Enter']) act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { code, key: code === 'Enter' ? 'Enter' : code.slice(3), bubbles: true, cancelable: true }));
    });
    await act(async () => button('保存快捷标注').click());
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({ quickAnnotations: [{ binding: 'KeyQ KeyW KeyE' }] });
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("edits and saves a migrated preset using the current revision while retaining identity", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const old: Template = { ...template, revision: 23, fields: [{ key: "phrase", label: "Phrase", kind: "text", default: "default", required: false }] };
  const migrated = { id: "q", name: "Migrated", templateId: old.id, binding: "", values: { renamed: "" }, fieldIdentities: { renamed: "phrase" } };
  const save = vi.fn(async (_config: AppConfig) => ({ ok: true as const }));
  try {
    act(() => root.render(<TooltipProvider><QuickAnnotations config={{ ...config as AppConfig, quickAnnotations: [migrated] }} template={old} onSave={save} onUse={() => {}} onClose={() => {}} canUse={true}/></TooltipProvider>));
    expect(host.textContent).toContain("当前模板 Test · r23");
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="编辑快捷标注 Migrated"]')!.click());
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '保存快捷标注')!.click());
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0].quickAnnotations?.[0]).toMatchObject({ values: { phrase: "" }, fieldIdentities: { phrase: "phrase" } });
    expect(save.mock.calls[0]?.[0].quickAnnotations?.[0].values).not.toHaveProperty('renamed');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each(["save", "discard"])("prepares removed and reused fields as a valid draft, then %s explicitly", async (action) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const current: Template = { ...template, fields: [
    { key: "phrase", identity: "replacement", label: "Phrase", kind: "text", default: "new default", required: false },
    { key: "note", identity: "note-identity", label: "Note", kind: "text", default: "nonempty default", required: false },
  ] };
  const obsolete = { id: "q", name: "Repair", templateId: current.id, binding: "", values: { phrase: "old field value", renamed_note: "", removed: "keep until save" }, fieldIdentities: { phrase: "old-identity", renamed_note: "note-identity", removed: "removed-identity" } };
  const original = structuredClone(obsolete);
  const save = vi.fn(async (_config: AppConfig) => ({ ok: true as const }));
  const close = vi.fn();
  try {
    act(() => root.render(<TooltipProvider><QuickAnnotations config={{ ...config as AppConfig, quickAnnotations: [obsolete] }} template={current} onSave={save} onUse={() => {}} onClose={close} canUse={true}/></TooltipProvider>));
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="编辑快捷标注 Repair"]')!.click());
    expect(host.querySelector('[role="status"]')?.textContent).toContain('phrase、removed');
    expect(host.querySelector('[role="status"]')?.textContent).toContain('将在保存后移除');
    expect(save).not.toHaveBeenCalled();
    expect(obsolete).toEqual(original);
    if (action === 'save') {
      await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === '保存快捷标注')!.click());
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].quickAnnotations?.[0]).toMatchObject({ values: { phrase: "new default", note: "" }, fieldIdentities: { phrase: "replacement", note: "note-identity" } });
      expect(save.mock.calls[0]?.[0].quickAnnotations?.[0].values).not.toHaveProperty('removed');
      expect(save.mock.calls[0]?.[0].quickAnnotations?.[0].values).not.toHaveProperty('renamed_note');
    } else {
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="关闭快捷标注"]')!.click());
      act(() => Array.from(document.querySelectorAll('button')).find(b => b.textContent === '放弃修改')!.click());
      expect(close).toHaveBeenCalledOnce();
      expect(save).not.toHaveBeenCalled();
    }
    expect(obsolete).toEqual(original);
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
