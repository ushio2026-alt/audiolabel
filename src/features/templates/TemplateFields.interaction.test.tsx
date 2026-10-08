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
