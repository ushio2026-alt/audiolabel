// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AnnotationRepairDialog } from "./AnnotationRepairDialog";
import { client } from "../../lib/desktop";
import type { RepairPlan } from "../../lib/contracts";
it("requires explicit confirmation, lists removed columns, and displays actual completion and backup", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const plan: RepairPlan = { path: "/fixture/a.tsv", format: "tsv", revision: "v1", rows: 2, currentFields: ["legacy"], targetFields: ["start_sec", "end_sec", "duration_sec", "note"], removedFields: ["legacy"], addedFields: ["note"] };
  const adapter = { ...client, planAnnotationRepair: vi.fn(async () => plan) };
  const repair = vi.fn(async () => ({ backup: "/fixture/a.tsv.backup" }));
  const reference = { id: "template", revision: 1 };
  const issue = { kind: "template-format", row: null, severity: "warning" as const, message: "mismatch", fileId: "a", fileName: "a.wav", revision: "v1" };
  const close = vi.fn();
  try {
    await act(async () => root.render(<AnnotationRepairDialog client={adapter} reference={reference} issue={issue} repair={repair} onClose={close} />));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("将移除的列: legacy");
    expect(document.body.textContent).toContain("新旧字段的空值按模板默认值补齐，非空值保持不变");
    expect(repair).not.toHaveBeenCalled();
    const confirm = [...document.querySelectorAll("button")].find(b => b.textContent === "确认转换并备份")!;
    await act(async () => confirm.click());
    expect(repair).toHaveBeenCalledExactlyOnceWith("a", reference, plan);
    expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("100");
    expect(document.body.textContent).toContain("/fixture/a.tsv.backup");
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
it("refuses a plan from a changed file before offering confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const adapter = { ...client, planAnnotationRepair: vi.fn(async (): Promise<RepairPlan> => ({ path: "/fixture/a.txt", format: "txt", revision: "new", rows: 0, currentFields: [], targetFields: [], removedFields: [], addedFields: [] })) };
  const repair = vi.fn();
  try {
    await act(async () => root.render(<AnnotationRepairDialog client={adapter} reference={{ id: "template", revision: 1 }} issue={{ row: null, severity: "warning", message: "", fileId: "a", fileName: "a.wav", revision: "old" }} repair={repair} onClose={() => {}} />));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("文件已变化");
    expect([...document.querySelectorAll("button")].some(b => b.textContent === "确认转换并备份")).toBe(false);
    expect(repair).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
