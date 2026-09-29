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
