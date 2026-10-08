// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AnnotationHistory } from "./AnnotationHistory";
it("exposes the full filename, copies it and navigates through the guarded workspace callback", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const copy = vi.fn(async () => {}); vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const host = document.createElement("div"), root = createRoot(host); document.body.append(host);
  const item = { id: 1, fileId: "a", fileName: "very-long-synthetic-annotation-filename.wav", path: "/fixture/a.wav", action: "新增标注", time: "2026-01-01T00:00:00Z", rows: 1 };
  const navigate = vi.fn(async () => true).mockResolvedValueOnce(false);
  try {
    await act(async () => root.render(<AnnotationHistory activity={[item]} undo={[]} locked={false} onNavigate={navigate} />));
    await act(async () => host.querySelector<HTMLButtonElement>(".history-file-name")!.click());
    expect(document.querySelector(".history-file-card strong")?.textContent).toBe(item.fileName);
    const buttons = document.querySelectorAll<HTMLButtonElement>(".history-card-actions button");
    await act(async () => buttons[0].click());
    expect(copy).toHaveBeenCalledExactlyOnceWith(item.fileName);
    await act(async () => buttons[1].click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith(item);
    expect(document.querySelector('[role="status"]')?.textContent).toContain("跳转失败");
    expect(document.querySelector(".history-file-card")).not.toBeNull();
    await act(async () => document.querySelectorAll<HTMLButtonElement>(".history-card-actions button")[1].click());
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".history-file-card")).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
