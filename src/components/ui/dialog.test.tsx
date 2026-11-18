// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Dialog, TooltipProvider } from "./controls";
it("opens a button-only dialog without focusing the tooltip-bearing close button", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><Dialog open title="日期" description="范围" onClose={() => {}}><button>应用</button></Dialog></TooltipProvider>));
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true));
    expect(document.activeElement?.getAttribute("aria-label")).not.toBe("关闭弹窗");
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
