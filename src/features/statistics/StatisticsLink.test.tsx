// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "../../App";
import { defaults } from "../../lib/annotation";
import { workspaceKey } from "../session/workspace-session";
import { client, statisticsAdapter } from "../../lib/desktop";

it.each([0, 250])("syncs the linked file list with committed changes and refreshes until cleared (response delay %i ms)", async delay => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));
  const styleProto = Object.getPrototypeOf(document.createElement("div").style);
  const left = Object.getOwnPropertyDescriptor(styleProto, "left")!;
  Object.defineProperty(styleProto, "left", { configurable: true, get: left.get,
    set(value) { try { left.set!.call(this, value); } catch { /* jsdom does not parse the playhead calc. */ } } });

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const importLocal = client.importLocal;
  const saved: { id: string; revision: string }[] = [];
  const row = { start_sec: "0", end_sec: "1", duration_sec: "1", wake_word: "Match" };
  vi.spyOn(client, "importLocal").mockImplementation(async (...args) => {
    const files = await importLocal(...args);
    const [template] = await client.listTemplates!();
    await client.activateTemplate!(workspaceKey({ sourcePaths: args[0] }), files.map(file => file.id), {
      id: template.id, revision: template.revision ?? 1,
    });
    for (const file of files.slice(0, 2)) {
      const result = await client.saveLabels(file.id, "preview-0", [{ ...defaults(template), ...row }]);
      saved.push({ id: file.id, revision: result.document.revision });
    }
    return files;
  });
  const openStatistics = statisticsAdapter.open;
  vi.spyOn(statisticsAdapter, "open").mockImplementation(async () => {
    const channel = await openStatistics();
    return { ...channel, status: async (...args) => {
      await new Promise(resolve => setTimeout(resolve, delay));
      return channel.status(...args);
    } };
  });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const button = (label: string) => Array.from(document.querySelectorAll("button")).find(b => b.getAttribute("aria-label") === label || b.textContent === label)!;
  // Lazy module loading and the statistics response may outlast a fixed sleep on CI.
  const settle = async () => {
    const deadline = Date.now() + 10000;
    do {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      if (host.querySelector<HTMLButtonElement>(".statistics-legend-item")?.disabled === false) return;
    } while (Date.now() < deadline);
    expect(host.querySelector<HTMLButtonElement>(".statistics-legend-item")?.disabled).toBe(false);
  };
  const highlighted = () => host.querySelector('.statistics-legend-item[aria-pressed="true"] .statistics-legend-name')?.textContent;
  const match = () => host.querySelector(".statistics-filter")?.textContent ?? "";
  try {
    await act(async () => root.render(<App />));
    await act(async () => button("加载演示工作区").click());
    await act(async () => button("添加右侧标签页").dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",bubbles:true})));
    await act(async () => (Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(e => e.textContent?.includes("标注统计"))!).click());
    await settle();
    await act(async () => host.querySelector<HTMLElement>(".statistics-legend-item")!.click());
    expect(match()).toContain("2 个文件");
    await act(async () => button("收起右侧栏").click());
    expect.soft(match()).toContain("2 个文件");
    await act(async () => button("展开右侧栏").click());
    await settle();
    expect.soft(match()).toContain("2 个文件");
    await act(async () => host.querySelector<HTMLElement>(".statistics-legend-item")!.click());
    const fileRows = host.querySelectorAll<HTMLElement>('.file-row');
    await act(async () => fileRows[1].click());
    await settle();
    expect.soft(match()).toContain("2 个文件");
    await act(async () => button("刷新统计").click());
    await settle();
    expect.soft(match()).toContain("2 个文件");
    await act(async () => host.querySelector<HTMLElement>(".annotations-panel tbody tr")!.click());
    await act(async () => button("编辑选中标注").click());
    const word = Array.from(document.querySelectorAll<HTMLInputElement>(".annotation-dialog input")).find(input => input.value === "Match")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(word, "Changed");
      word.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(match()).toContain("2 个文件");
    await act(async () => button("保存标注").click());
    await settle();
    expect(host.querySelector(".statistics-chart-legend")?.textContent).toContain("Changed");
    expect(highlighted()).toBe("Match");
    expect(match()).toContain("1 个文件");
    expect(host.querySelectorAll(".file-row")).toHaveLength(1);
    await act(async () => button("撤销").click());
    await settle();
    expect(match()).toContain("2 个文件");
    await act(async () => host.querySelector<HTMLElement>(".annotations-panel tbody tr")!.click());
    await act(async () => button("删除选中标注").click());
    await act(async () => button("删除并保存").click());
    await settle();
    expect(host.querySelector(".statistics-summary")?.textContent).toContain("1 条标注 · 1 个文件");
    expect.soft(match()).toContain("1 个文件");
    expect.soft(host.querySelectorAll(".file-row")).toHaveLength(1);
    await act(async () => button("撤销").click());
    await settle();
    expect(host.querySelector(".statistics-summary")?.textContent).toContain("2 条标注 · 2 个文件");
    expect(match()).toContain("2 个文件");
    // An external edit moves one file to another group without changing the total.
    await client.saveLabels(saved[0].id, saved[0].revision, [{ ...row, wake_word: "Other" }]);
    await act(async () => button("刷新统计").click());
    await settle();
    expect(highlighted()).toBe("Match");
    expect(match()).toContain("1 个文件");
    expect(host.querySelectorAll(".file-row")).toHaveLength(1);
    // A hidden chart still updates membership. An absent group stays selected with zero files.
    await act(async () => button("收起右侧栏").click());
    await act(async () => button("重做").click());
    expect(match()).toContain("0 个文件");
    expect(host.querySelectorAll(".file-row")).toHaveLength(0);
    await act(async () => button("展开右侧栏").click());
    await settle();
    expect(host.querySelector(".statistics-legend-item")?.textContent).toContain("Other");
    expect(match()).toContain("0 个文件");
    expect(highlighted()).toBeUndefined();
    await act(async () => button("撤销").click());
    await settle();
    expect(match()).toContain("1 个文件");
    // A newly imported workspace has its own filter; returning restores the old match.
    const oldTab = host.querySelector<HTMLElement>('[role="tablist"][aria-label="文件工作区"] [role="tab"]')!;
    await act(async () => button("打开新工作区").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await act(async () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(e => e.textContent?.includes("打开目录"))!.click());
    await settle();
    expect(match()).toBe("");
    await act(async () => oldTab.dispatchEvent(new MouseEvent("mousedown", {button:0,bubbles:true})));
    await settle();
    expect(match()).toContain("1 个文件");
    await act(async () => button("刷新统计").click());
    await act(async () => host.querySelector<HTMLButtonElement>(".statistics-filter button")!.click());
    await settle();
    expect(host.querySelector(".statistics-filter")).toBeNull();
    expect(highlighted()).toBeUndefined();
  } finally {
    await act(async () => root.unmount()); host.remove(); Object.defineProperty(styleProto, "left", left);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
}, 60000);
