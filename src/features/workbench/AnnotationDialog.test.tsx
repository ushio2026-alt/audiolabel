// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { client } from "../../lib/desktop";
import { AnnotationSession } from "../session/annotation-session";
import { AnnotationDialog } from "./AnnotationDialog";

function Editor({ session }: { session: AnnotationSession }) {
  const { draft, boot, active, opened } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return draft && <AnnotationDialog session={session} draft={draft} template={boot!.template}
    fileName={active!.name} duration={opened!.audio.duration} busy={false} />;
}

it.each(["new", "edit"])("only confirms cancellation of outstanding changes in the %s annotation dialog", async mode => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const session = new AnnotationSession(client);
  const click = (text: string) => act(async () => {
    Array.from(document.querySelectorAll("button")).find(b => b.textContent === text)!.click();
  });
  try {
    await session.initialize();
    const [file] = await client.importLocal([]);
    await session.open(file);
    session.setSelection([1, 2]);
    session.beginEdit();
    if (mode === "edit") {
      session.updateDraft({ field: "wake_word", value: "原标注" });
      expect((await session.submit()).ok).toBe(true);
      session.beginEdit(0);
    }
    await act(async () => root.render(<TooltipProvider><Editor session={session} /></TooltipProvider>));
    const initial = session.getSnapshot().draft!.row.wake_word;
    const input = Array.from(document.querySelectorAll<HTMLInputElement>(".annotation-dialog input")).find(el => el.value === initial)!;
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await type("临时修改");
    await click("取消");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("放弃尚未保存的修改");
    await click("继续编辑");
    await type(initial);
    expect(session.getSnapshot().draft?.row.wake_word).toBe(initial);
    await click("取消");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(session.getSnapshot().draft).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
