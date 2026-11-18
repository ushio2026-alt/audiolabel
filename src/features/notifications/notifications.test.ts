import { expect, it, vi } from "vitest";
const calls = vi.hoisted(() => ({
  loading: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: calls }));
import { notify } from "./notifications";
it("keeps distinct notice kinds and bounds queued sources while updating a repeated source", () => {
  notify("error", "failure", "file");
  notify("error", "failure", "workspace");
  expect(calls.error).toHaveBeenCalledOnce();
  notify("warning", "warning", "config");
  notify("success", "saved", "save");
  notify("info", "info", "guide");
  expect(calls.error).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ id: "file", duration: 9000 }),
  );
  expect(calls.success).toHaveBeenCalledOnce();
  expect(calls.warning).toHaveBeenCalledOnce();
  notify("error", "retry failed", "file");
  expect(calls.dismiss).not.toHaveBeenCalled();
  for (let i = 0; i < 5; i++) notify("info", `operation ${i}`, `extra${i}`);
  expect(calls.dismiss).toHaveBeenCalledTimes(1);
});

it("keeps progress open and updates the same toast to a dismissible result", () => {
  notify("loading", "preparing", "annotation-export");
  notify("loading", "copying 1/2", "annotation-export");
  expect(calls.loading).toHaveBeenCalledTimes(2);
  expect(calls.loading).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    id: "annotation-export", duration: Infinity, closeButton: false, dismissible: false,
  }));
  notify("success", "exported", "annotation-export");
  expect(calls.success).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    id: "annotation-export", duration: 6000, closeButton: true, dismissible: true,
  }));
  notify("loading", "preparing", "annotation-export");
  notify("error", "disk full", "annotation-export");
  expect(calls.error).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    id: "annotation-export", duration: 9000, closeButton: true, dismissible: true,
  }));
});
