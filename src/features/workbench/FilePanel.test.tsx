// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { notify } from "../notifications/notifications";
vi.mock("../notifications/notifications", () => ({ notify: vi.fn() }));
import { FilePanel } from "./FilePanel";
import type { WorkspaceTab } from "../session/workspace-session";

it("updates background summaries without remeasuring unchanged filenames or losing current row data", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const measureText = vi.fn((name: string) => ({ width: name.length * 8 }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ measureText } as unknown as CanvasRenderingContext2D);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), onOpen = vi.fn();
  let durations: Record<string, number> = {};
  let counts: Record<string, number> = {};
  let tab: WorkspaceTab = { id: "work", name: "work", sourcePaths: [], revision: 0, query: "", filter: "all", ascending: true,
    selection: [0, 0], visits: [], cursor: -1,
    files: Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: `${String(i).padStart(4, "0")}.wav`, path: `/${i}.wav`, sourceId: "local", summaryPending: true })) };
  const render = () => act(() => root.render(<TooltipProvider><FilePanel tab={tab} activeId="0"
    statuses={Object.fromEntries(tab.files.map(file => [file.id, file.summaryPending ? "loading" as const : "annotated" as const]))}
    counts={counts} durations={durations} disabled={false} onOpen={onOpen} onChange={() => {}} /></TooltipProvider>));
  try {
    render();
    const scrollTo = vi.fn();
    Object.defineProperty(host.querySelector('[role="list"]')!, "scrollTo", { value: scrollTo });
    const locate = host.querySelector<HTMLButtonElement>('[aria-label="定位当前查看的文件"]')!;
    act(() => locate.click());
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    tab = { ...tab, query: "0999" };
    render();
    act(() => locate.click());
    expect(notify).toHaveBeenLastCalledWith("info", expect.stringContaining("当前文件不在筛选结果中"));
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    tab = { ...tab, query: "" };
    render();
    expect(host.querySelector('[data-file-id="0"]')?.textContent).toContain("待读取");
    expect(host.querySelector('.file-summary')?.textContent).toContain("待读取 1000");
    expect(host.querySelector(".annotation-count")).toBeNull();
    const initialMeasurements = measureText.mock.calls.length;
    tab = { ...tab, files: tab.files.map(file => ({ ...file, summaryPending: false, summary: { rows: 1, duration: 5, error: null } })) };
    counts = Object.fromEntries(tab.files.map(f => [f.id, 1]));
    durations = { "0": 5 };
    render();
    expect(measureText.mock.calls.length - initialMeasurements).toBeLessThan(10);
    act(() => host.querySelector<HTMLButtonElement>('[data-file-id="0"]')!.click());
    expect(onOpen).toHaveBeenLastCalledWith(tab.files[0]);
    expect(host.querySelector('[data-file-id="0"]')?.textContent).toContain("0:05.00");
    expect(host.querySelector('[data-file-id="0"]')?.textContent).toContain("已标注");
    expect(host.querySelector('.file-summary')?.textContent).not.toContain("待读取");
    const count = () => host.querySelector('[data-file-id="0"] .annotation-count')?.textContent;
    expect(count()).toBe("1");
    counts = { ...counts, "0": 1234 };
    render();
    expect(count()).toBe("1234");
    expect(host.querySelector('.file-summary')?.textContent).toContain("已标注 1000");
  } finally {
    act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});

it("preserves import numbers and jumps to the most recent file within the filter", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const host = document.createElement("div"); document.body.append(host);
  const scroll = vi.fn();
  const root = createRoot(host), onOpen = vi.fn(), onChange = vi.fn();
  const latest = vi.fn(async (_ids: string[]) => "b");
  const files = ["a", "b", "c"].map((id, i) => ({ ordinal: i + 1, id, name: `${id}.wav`, path: `/${id}.wav`, sourceId: "local" }));
  const tab: WorkspaceTab = { id: "w", name: "w", sourcePaths: [], revision: 0, query: "b", filter: "all", ascending: true,
    selection: [0, 0], visits: [], cursor: -1, files, lastAnnotatedId: "c" };
  try {
    act(() => root.render(<TooltipProvider><FilePanel tab={tab} latestAnnotated={latest} counts={{ c: 2 }} statuses={{ a: "pending", b: "pending", c: "annotated" }} durations={{}} disabled={false} onOpen={onOpen} onChange={onChange} /></TooltipProvider>));
    expect(host.querySelector('[data-file-id="b"] .file-index')?.textContent).toBe("2");
    Object.defineProperty(host.querySelector('[role="list"]')!, "scrollTo", { value: scroll });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="跳转到最近标注的文件"]')!.click());
    expect(latest).toHaveBeenCalledWith(["b"]);
    expect(onChange).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(files[1]);
    // After deleting A, the same filter still contains only B. A deleted audio, a removed
    // list entry and a deleted sidecar all use that slot even when another saved file exists.
    for (const reason of ["missing", "removed", "annotation"] as const) {
      latest.mockClear(); onOpen.mockClear();
      const deleted = { ...tab, lastAnnotatedId: undefined, deletedRecent: { file: files[0], reason } };
      act(() => root.render(<TooltipProvider><FilePanel tab={deleted} latestAnnotated={latest} counts={{}} statuses={{ a: "pending", b: "pending", c: "pending" }} durations={{}} disabled={false} onOpen={onOpen} onChange={onChange} /></TooltipProvider>));
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="跳转到最近标注的文件"]')!.click());
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(files[1]);
      expect(latest).not.toHaveBeenCalled();
      expect(notify).toHaveBeenLastCalledWith("info", expect.stringMatching(/#1.*下一项 #2/));
    }
  } finally { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
