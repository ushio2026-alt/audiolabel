// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { StatisticsChart } from "./StatisticsChart";

it.each(["pie", "donut", "column"] as const)("updates %s tooltip when crossing directly into another mark", async mode => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const onChoose = vi.fn();
  const groups = [{ values: ["Alpha"], rows: 3, fileIds: ["a"] }, { values: ["Beta"], rows: 1, fileIds: ["b"] }];
  const move = (element: Element, type: string, relatedTarget: Element | null) => {
    const event = new MouseEvent(type, { bubbles: true, relatedTarget, clientX: 30, clientY: 30 });
    Object.defineProperty(event, "pointerType", { value: "mouse" }); element.dispatchEvent(event);
  };
  try {
    await act(async () => root.render(<TooltipProvider delayDuration={0}><StatisticsChart groups={groups} mode={mode} metric="rows" name={g => g.values[0]!} disabled={false} onChoose={onChoose} onViewAll={() => {}} /></TooltipProvider>));
    const [a, b] = host.querySelectorAll(".statistics-chart-mark");
    await act(async () => { move(a, "pointerover", null); move(a, "pointermove", null); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Alpha");
    await act(async () => { move(a, "pointerout", b); move(a, "pointerleave", b); move(b, "pointerover", a); move(b, "pointermove", a); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Beta");
    expect(document.querySelector('[role="tooltip"]')?.textContent).not.toContain("Alpha");
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
    const legend = host.querySelector(".statistics-legend-item")!;
    await act(async () => { move(b, "pointerout", legend); move(b, "pointerleave", legend); move(legend, "pointerover", b); move(legend, "pointermove", b); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Alpha");
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true})));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await act(async () => b.dispatchEvent(new FocusEvent("focusin", {bubbles:true})));
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Beta");
    await act(async () => b.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",bubbles:true})));
    expect(onChoose).toHaveBeenCalledWith(groups[1]);

  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
