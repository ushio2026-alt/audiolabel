// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AlertDialog, AlertDialogCancel } from "./alert-dialog";
import { Button } from "./button";

it.each([false, true])("keeps initial keyboard focus inside the dialog when busy=%s", async busy => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const trigger = document.createElement("button");
  document.body.append(host, trigger);
  trigger.focus();
  const root = createRoot(host);
  const close = vi.fn();
  try {
    await act(async () => root.render(<AlertDialog open busy={busy} onClose={close} title="同步字段" description="正在准备文件" footer={<AlertDialogCancel asChild><Button disabled={busy}>取消</Button></AlertDialogCancel>} />));
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')?.contains(document.activeElement)).toBe(true));
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(close).toHaveBeenCalledTimes(busy ? 0 : 1);
  } finally {
    await act(async () => root.unmount());
    host.remove(); trigger.remove(); vi.unstubAllGlobals();
  }
});
