import { expect, it, vi } from "vitest";
import { client } from "../../lib/desktop";
import { AnnotationSession } from "./annotation-session";
import { WorkspaceSession } from "./workspace-session";
import type { DesktopClient, FileItem } from "../../lib/contracts";
async function fixture() {
  let fail = "";
  const file = (id: string): FileItem => ({
    id,
    name: `${id}.wav`,
    path: `/${id}.wav`,
    sourceId: "test",
    summary: { rows: 0, duration: 8, error: null },
  });
  const adapter: DesktopClient = {
    ...client,
    importLocal: vi.fn(async (paths) => paths.map(file)),
    retainLocal: vi.fn(async () => {}),
    openAudio: vi.fn(async (id) => {
      if (id === fail) throw new Error("decode failed");
      return client.openAudio(id);
    }),
    stop: vi.fn(async () => {}),
  };
  const session = new AnnotationSession(adapter);
  await session.initialize();
  const workspace = new WorkspaceSession(adapter, session);
  return {
    session,
    workspace,
    adapter,
    fail: (id: string) => {
      fail = id;
    },
  };
}
it("isolates catalogs, filters and view state while navigation history follows opened files", async () => {
  const { session, workspace } = await fixture();
  await workspace.openSource(["a", "b"], "first");
  const a = workspace.getSnapshot().activeId!;
  workspace.updateTab({ query: "a", filter: "pending" });
  workspace.updateView([1, 4]);
  session.setSelection([1, 2]);
  await workspace.openSource(["c"], "second");
  expect(session.getSnapshot().files.map((f) => f.id)).toEqual(["c"]);
  await workspace.switchTab(a);
  expect(session.getSnapshot().active?.id).toBe("a");
  expect(session.getSnapshot().selection).toEqual([1, 2]);
  expect(workspace.getSnapshot().tabs[0]).toMatchObject({
    query: "a",
    view: [1, 4],
  });
  await workspace.openFile(a, "b");
  await workspace.visit(-1);
  expect(session.getSnapshot().active?.id).toBe("a");
  await workspace.visit(1);
  expect(session.getSnapshot().active?.id).toBe("b");
});
it("protects drafts and preserves the prior workspace when a target cannot open", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const a = f.workspace.getSnapshot().activeId!;
  await f.workspace.openSource(["b"], "second");
  const b = f.workspace.getSnapshot().activeId!;
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(await f.workspace.switchTab(a)).toBe(false);
  expect(await f.workspace.closeEditor()).toBe(false);
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  f.fail("a");
  expect(await f.workspace.switchTab(a)).toBe(false);
  expect(f.workspace.getSnapshot().activeId).toBe(b);
  expect(f.session.getSnapshot().active?.id).toBe("b");
  expect(f.session.getSnapshot().files.map((f) => f.id)).toEqual(["b"]);
});
it("closes and restores editors without dropping a catalog; releases only unreferenced assets", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  const first = f.workspace.getSnapshot().activeId!;
  await f.workspace.openSource(["a"], "second");
  const second = f.workspace.getSnapshot().activeId!;
  await f.workspace.closeEditor();
  expect(f.session.getSnapshot().active).toBeUndefined();
  expect(f.workspace.getSnapshot().tabs).toHaveLength(2);
  await f.workspace.openFile(second, "a");
  expect(f.session.getSnapshot().active?.id).toBe("a");
  await f.workspace.closeTab(first);
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(["a"]);
  await f.workspace.closeTab(second);
  expect(f.session.getSnapshot().files).toEqual([]);
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith([]);
});
it("rolls back a failed source without a ghost tab or replacing the previous audio", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "working");
  const before = f.workspace.getSnapshot().activeId;
  f.fail("bad");
  expect(await f.workspace.openSource(["bad"], "oversize")).toBe(false);
  expect(f.workspace.getSnapshot().tabs).toHaveLength(1);
  expect(f.workspace.getSnapshot().activeId).toBe(before);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(["a"]);
});
it("does not reopen or rescan when the active file or tab is clicked again", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  await f.workspace.switchTab(id);
  await f.workspace.openFile(id, "a");
  expect(f.adapter.openAudio).toHaveBeenCalledTimes(1);
  expect(f.adapter.importLocal).toHaveBeenCalledTimes(1);
});

it("tracks automatic file advances without leaking the previous viewport", async () => {
  const { session, workspace } = await fixture();
  await workspace.openSource(["a", "b"], "first");
  workspace.updateView([1, 4]);
  await session.open(session.getSnapshot().files[1]);
  workspace.synchronize();
  expect(workspace.getSnapshot().tabs[0]).toMatchObject({
    activeId: "b",
    visits: ["a", "b"],
    cursor: 1,
  });
  expect(workspace.getSnapshot().tabs[0].view).toBeUndefined();
  await workspace.visit(-1);
  expect(session.getSnapshot().active?.id).toBe("a");
});
it("closing a background tab and updating viewport do not reload or lock the editor", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const a = f.workspace.getSnapshot().activeId!;
  await f.workspace.openSource(["b"], "second");
  const receive = vi.fn(() => f.workspace.getSnapshot().busy);
  f.workspace.subscribe(receive);
  for (let i = 0; i < 100; i++) f.workspace.updateView([i / 100, 4]);
  expect(receive).not.toHaveBeenCalled();
  await f.workspace.closeTab(a);
  expect(receive.mock.results.every((v) => v.value === false)).toBe(true);
  expect(f.adapter.openAudio).toHaveBeenCalledTimes(2);
  expect(f.adapter.importLocal).toHaveBeenCalledTimes(2);
  expect(f.session.getSnapshot().active?.id).toBe("b");
});
it("does not restore another file's remembered viewport before the new canvas mounts", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  f.workspace.updateView([1, 4]);
  await f.workspace.openFile(id, "b");
  await f.workspace.openSource(["c"], "second");
  expect(f.workspace.getSnapshot().tabs[0].view).toBeUndefined();
});

it("reopens recent files through the workspace transaction and reuses existing catalogs", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const first = f.workspace.getSnapshot().activeId;
  await f.workspace.openSource(["b"], "second");
  expect(await f.workspace.openRecentFile("/a.wav", "a.wav")).toBe(true);
  expect(f.workspace.getSnapshot().activeId).toBe(first);
  expect(f.workspace.getSnapshot().tabs).toHaveLength(2);
  expect(f.adapter.importLocal).toHaveBeenCalledTimes(2);
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(await f.workspace.openRecentFile("/b.wav", "b.wav")).toBe(false);
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  f.fail("missing");
  expect(await f.workspace.openRecentFile("missing", "missing.wav")).toBe(
    false,
  );
  expect(f.workspace.getSnapshot().activeId).toBe(first);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.workspace.getSnapshot().tabs).toHaveLength(2);
});

it("reopens a recent directory as a fresh catalog while recent files reuse their workspace", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const first = f.workspace.getSnapshot().activeId;
  expect(
    await f.workspace.openRecentSource({
      kind: "directory",
      path: "folder",
      name: "folder",
    }),
  ).toBe(true);
  expect(f.adapter.importLocal).toHaveBeenLastCalledWith(["folder"]);
  expect(
    await f.workspace.openRecentSource({
      kind: "file",
      path: "/a.wav",
      name: "a.wav",
    }),
  ).toBe(true);
  expect(f.workspace.getSnapshot().activeId).toBe(first);
  expect(f.adapter.importLocal).toHaveBeenCalledTimes(2);
  f.fail("missing-folder");
  expect(
    await f.workspace.openRecentSource({
      kind: "directory",
      path: "missing-folder",
      name: "missing",
    }),
  ).toBe(false);
  expect(f.workspace.getSnapshot().activeId).toBe(first);
  expect(f.workspace.getSnapshot().tabs).toHaveLength(2);
});
