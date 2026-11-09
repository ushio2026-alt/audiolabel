// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TemplateFields } from "./TemplateFields";
import { parseTemplate } from "./template-model";
import raw from "../../../config/templates/wake-word.json";
import { defaults } from "../../lib/annotation";
import { TooltipProvider } from "../../components/ui/controls";
it("selects radio and checkbox by their whole label area exactly once and honors disabled controls", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const template = parseTemplate(raw), change = vi.fn();
  const render = (disabled = false) => act(async () => root.render(<TooltipProvider><TemplateFields template={template} row={defaults(template)} onChange={change} disabled={disabled} /></TooltipProvider>));
  try {
    await render();
    const radio = host.querySelectorAll<HTMLLabelElement>(".radio-option")[1];
    await act(async () => radio.click());
    expect(change).toHaveBeenCalledExactlyOnceWith("speaker_type", "成年女");
    change.mockClear();
    const check = host.querySelector<HTMLLabelElement>(".checkbox-field")!;
    await act(async () => check.click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0][1]).toBe("yes");
    change.mockClear();
    const row = host.querySelector<HTMLDivElement>('[data-choice="toggle"] > .template-field-body')!;
    await act(async () => row.click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0][1]).toBe("yes");
    change.mockClear(); await render(true);
    await act(async () => { radio.click(); check.click(); row.click(); });
    expect(change).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each(["left", "top", "hidden"] as const)("shows %s field description in the existing tooltip without changing the value", async placement => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const template = parseTemplate(raw), change = vi.fn(), submit = vi.fn();
  const field = template.fields.find(f => f.key === "mixed_voice")!;
  field.description = "只记录当前片段中的其他人声。";
  template.fields = [field];
  template.ui = { groups: [{ id: "help", label: "填写说明", items: [{ field: field.key, widget: "checkbox", labelPlacement: placement }] }] };
  try {
    await act(async () => root.render(<TooltipProvider><form onSubmit={submit}>
      <TemplateFields template={template} row={defaults(template)} onChange={change} />
    </form></TooltipProvider>));
    expect(host.querySelector(".field-help-trigger")).toBeNull();
    const trigger = host.querySelector<HTMLElement>(placement === "hidden" ? ".template-field-control" : ".template-field-label")!;
    await act(async () => trigger.focus());
    const tooltip = document.querySelector<HTMLElement>(".tooltip")!;
    expect(tooltip.textContent).toContain(field.label);
    expect(tooltip.querySelector(".template-label-description")?.textContent).toBe(field.description);
    expect(tooltip.querySelector(".template-label-description svg")).not.toBeNull();
    expect(change).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector(".tooltip")).toBeNull();
    if (placement !== "hidden") {
      await act(async () => trigger.click());
      expect(change).toHaveBeenCalledExactlyOnceWith("mixed_voice", "yes");
    }
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
