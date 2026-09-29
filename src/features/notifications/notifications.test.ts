import { expect, it, vi } from "vitest";
const calls = vi.hoisted(() => ({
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
