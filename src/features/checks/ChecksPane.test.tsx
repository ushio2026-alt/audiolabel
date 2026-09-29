// @vitest-environment jsdom
import { act, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/controls";
import { ChecksPane } from "./ChecksPane";
import { checkFile } from "../../lib/desktop";
import type { Template } from "../../lib/contracts";
import template from "../../../config/templates/wake-word.json";

vi.mock("../../lib/desktop", () => ({ native: true, checkFile: vi.fn() }));
vi.mock("../../components/ui/scroll-area", () => ({ ScrollArea: ({ children, viewportRef }: { children: ReactNode; viewportRef: Ref<HTMLDivElement> }) => <div ref={viewportRef}>{children}</div> }));

it("pages all retained results, locates the selected row and resets after a smaller rescan", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"), root = createRoot(host), locate = vi.fn(async () => {});
  const issues = Array.from({ length: 123 }, (_, row) => ({ row, severity: "warning" as const, message: `issue-${row}` }));
  vi.mocked(checkFile).mockResolvedValue({ revision: "saved", rows: 123, issues, issueCount: 123, errors: 0, warnings: 123 });
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(button => button.textContent === label)!;
    expect(button).toBeDefined(); await act(async () => button.click());
  };
  const render = async (maxIssues?: number) => act(async () => root.render(<TooltipProvider><ChecksPane files={[{ id: "a", name: "long-name.wav", path: "/a", sourceId: "local" }]} activeId="a" template={template as Template} documentVersion={0} reloadVersion={0} enabled dirty={false} onLocate={locate} maxIssues={maxIssues} /></TooltipProvider>));
  try {
    await render();
    expect(host.querySelectorAll('[role="checkbox"][data-state="checked"]')).toHaveLength(2);
    await click("开始检查");
    expect(host.querySelectorAll(".check-results li")).toHaveLength(50);
    expect(checkFile).toHaveBeenCalledWith("a", expect.anything(), expect.objectContaining({ singleRecord: true, maxIssues: 1000 }));
    await click("下一页");
    expect(host.querySelector(".check-results p")?.textContent).toContain("issue-50");
    await click("定位");
    expect(locate).toHaveBeenCalledWith(expect.objectContaining({ row: 50, revision: "saved" }));
    await click("下一页");
    expect(host.querySelectorAll(".check-results li")).toHaveLength(23);
    expect([...host.querySelectorAll("button")].find(b => b.textContent === "下一页")?.disabled).toBe(true);
    await render(2000);
    expect(host.querySelectorAll(".check-results li")).toHaveLength(23);
    expect(host.querySelector('input[aria-label="结果保留上限"]')).toBeNull();
    vi.mocked(checkFile).mockResolvedValue({ revision: "new", rows: 1, issues: issues.slice(0, 1), issueCount: 1, errors: 0, warnings: 1 });
    await click("开始检查");
    expect(checkFile).toHaveBeenLastCalledWith("a", expect.anything(), expect.objectContaining({ maxIssues: 2000 }));
    expect(host.querySelectorAll(".check-results li")).toHaveLength(1);
    expect(host.querySelector(".checks-pagination")?.textContent).toContain("第 1/1 页");
  } finally { act(() => root.unmount()); vi.unstubAllGlobals(); }
});
