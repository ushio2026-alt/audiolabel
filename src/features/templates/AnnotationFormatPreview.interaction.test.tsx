// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { client } from "../../lib/desktop";
import raw from "../../../config/templates/wake-word.json";
import { parseTemplate } from "./template-model";
import { AnnotationFormatPreview } from "./AnnotationFormatPreview";

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function render(previewAnnotationFormat: NonNullable<typeof client.previewAnnotationFormat>) {
  await act(async () => root.render(<TooltipProvider><AnnotationFormatPreview template={parseTemplate(raw)} row={{ wake_word: "sample" }} format="txt" client={{ ...client, previewAnnotationFormat }} /></TooltipProvider>));
}
it("starts collapsed without requesting content and loads only when expanded", async () => {
  const preview = vi.fn(async () => "current preview"); await render(preview);
  await act(async () => vi.advanceTimersByTime(200));
  expect(preview).not.toHaveBeenCalled();
  const toggle = host.querySelector<HTMLButtonElement>(".template-format-toggle")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  await act(async () => vi.advanceTimersByTime(200));
  expect(preview).toHaveBeenCalledOnce();
  expect(host.querySelector("pre")?.textContent).toBe("current preview");
  await act(async () => toggle.click()); expect(host.querySelector("pre")).toBeNull();
});
it("discards a request completed after collapse and generates fresh content on reopening", async () => {
  let finish!: (s: string) => void;
  const preview = vi.fn().mockImplementationOnce(() => new Promise<string>(r => { finish = r; })).mockResolvedValue("fresh");
  await render(preview);
  const toggle = host.querySelector<HTMLButtonElement>(".template-format-toggle")!;
  await act(async () => toggle.click()); await act(async () => vi.advanceTimersByTime(200));
  await act(async () => toggle.click()); await act(async () => finish("stale"));
  expect(host.querySelector("pre")).toBeNull();
  await act(async () => toggle.click()); await act(async () => vi.advanceTimersByTime(200));
  expect(host.querySelector("pre")?.textContent).toBe("fresh");
});
