import { expect, it, vi } from "vitest";
import { AnnotationExportSession } from "./export-session";
const exported = { path: "/out/batch", files: 2, bytes: 42 };
it("captures the workspace and scope and suppresses duplicate submissions through the picker", async () => {
  let choose!: (path: string) => void;
  const client = { exportWorkspaceAnnotations: vi.fn(async () => exported) };
  const session = new AnnotationExportSession(client, () => new Promise(resolve => { choose = resolve; }), () => true);
  const first = session.run("original", "saved");
  expect(session.getSnapshot()).toBe(true);
  expect(await session.run("other", "all")).toEqual({ kind: "busy" });
  choose("/out");
  expect(await first).toEqual({ kind: "exported", value: exported });
  expect(client.exportWorkspaceAnnotations).toHaveBeenCalledExactlyOnceWith("original", "saved", "/out");
  expect(session.getSnapshot()).toBe(false);
});
it("does not submit cancelled or closed workspace exports and can retry failures", async () => {
  const client = { exportWorkspaceAnnotations: vi.fn().mockRejectedValueOnce({ message: "disk full" }).mockResolvedValue(exported) };
  const available = vi.fn(() => false);
  const session = new AnnotationExportSession(client, async () => null, available);
  expect(await session.run("a", "all")).toEqual({ kind: "cancelled" });
  expect((await session.run("a", "all", "/out")).kind).toBe("error");
  expect(client.exportWorkspaceAnnotations).not.toHaveBeenCalled();
  available.mockReturnValue(true);
  expect(await session.run("a", "all", "/out")).toEqual({ kind: "error", error: "disk full" });
  expect(session.getSnapshot()).toBe(false);
  expect((await session.run("a", "all", "/out")).kind).toBe("exported");
});
