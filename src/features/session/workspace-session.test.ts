import { ioCapabilities } from "../../lib/io-concurrency";
import { expect, it, vi } from "vitest";
import { client } from "../../lib/desktop";
import { AnnotationSession } from "./annotation-session";
import { WorkspaceSession } from "./workspace-session";
import type { DesktopClient, FileItem } from "../../lib/contracts";

it("opens imported files when recent annotation lookup fails and exposes the degradation", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "existing");
  f.adapter.latestAnnotated = vi.fn().mockRejectedValue(new Error("database read failed"));
  expect(await f.workspace.openSource(["b"], "new")).toBe(true);
  expect(f.session.getSnapshot().active?.id).toBe("b");
  expect(f.workspace.getSnapshot().tabs).toHaveLength(2);
  expect(f.workspace.getSnapshot()).toMatchObject({ error: "", warning: expect.stringContaining("最近标注") });
  expect(f.workspace.getSnapshot().tabs[1].lastAnnotatedId).toBeUndefined();
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(["a", "b"], expect.any(Array));
});

it.each([true, false])("reloads with a failed recent lookup, foreground=%s, keeping only valid previous recency", async foreground => {
  const f = await fixture();
  f.adapter.latestAnnotated = vi.fn().mockResolvedValue("a");
  await f.workspace.openSource(["a", "b"], "target");
  const id = f.workspace.getSnapshot().activeId!;
  if (!foreground) {
    await f.workspace.openSource(["other"], "other");
    f.session.setSelection([1, 2]);
    f.session.beginEdit();
  }
  f.adapter.latestAnnotated = vi.fn().mockRejectedValue(new Error("database read failed"));
  expect(await f.workspace.reloadTab(id)).toBe(true);
  expect(f.workspace.getSnapshot().tabs[0].lastAnnotatedId).toBe("a");
  const b = f.workspace.getSnapshot().tabs[0].files[1];
  vi.mocked(f.adapter.importLocal).mockResolvedValueOnce([b]);
  expect(await f.workspace.reloadTab(id)).toBe(true);
  expect(f.workspace.getSnapshot().tabs[0]).toMatchObject({ files: [{ ...b, ordinal: 1 }], lastAnnotatedId: undefined });
  expect(f.workspace.getSnapshot()).toMatchObject({ error: "", warning: expect.stringContaining("最近标注") });
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(foreground ? ["b"] : ["b", "other"], expect.any(Array));
  expect(f.session.getSnapshot().active?.id).toBe(foreground ? "b" : "other");
  if (!foreground) expect(f.session.getSnapshot().draft).toBeDefined();
  f.adapter.latestAnnotated = vi.fn().mockResolvedValue("b");
  expect(await f.workspace.reloadTab(id)).toBe(true);
  expect(f.workspace.getSnapshot().warning).toBeUndefined();
});

it.each(["open", "reload"])("cleans unpublished imports when recency and audio both fail during %s", async action => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "existing");
  const before = f.workspace.getSnapshot().tabs;
  const authorized = new Set(["a"]);
  vi.mocked(f.adapter.importLocal).mockImplementation(async () => {
    authorized.add("bad");
    return [{ ...before[0].files[0], id: "bad", name: "bad.wav", path: "/bad.wav" }];
  });
  vi.mocked(f.adapter.retainLocal).mockImplementation(async ids => {
    for (const id of authorized) if (!ids.includes(id)) authorized.delete(id);
  });
  f.adapter.latestAnnotated = vi.fn().mockRejectedValue(new Error("database read failed"));
  f.fail("bad");
  expect(await (action === "open" ? f.workspace.openSource(["bad"], "failed") : f.workspace.reloadTab(before[0].id))).toBe(false);
  expect(f.workspace.getSnapshot().tabs).toEqual(before);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect([...authorized]).toEqual(["a"]);
});

it("reloads the original source in place, preserving filters and releasing removed files", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  f.workspace.updateTab({
    query: "custom",
    filter: "pending",
    ascending: false,
  });
  f.session.setSelection([1, 2]);
  const onlyB = f.workspace.getSnapshot().tabs[0].files[1];
  vi.mocked(f.adapter.importLocal).mockResolvedValueOnce([onlyB]);
  expect(await f.workspace.reloadTab(id)).toBe(true);
  expect(f.adapter.importLocal).toHaveBeenLastCalledWith(["a", "b"], expect.any(Function));
  expect(f.workspace.getSnapshot().tabs).toHaveLength(1);
  expect(f.workspace.getSnapshot().tabs[0]).toMatchObject({
    id,
    query: "custom",
    filter: "pending",
    ascending: false,
    activeId: "b",
    revision: 1,
    selection: [0, 0],
  });
  expect(f.session.getSnapshot().active?.id).toBe("b");
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(
    ["b"],
    expect.any(Array),
  );
});

it("reload failure keeps the catalog and audio; background reload does not activate or interrupt a draft", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  const a = f.workspace.getSnapshot().activeId!;
  await f.workspace.openSource(["b"], "second");
  const b = f.workspace.getSnapshot().activeId!;
  const before = f.workspace.getSnapshot().tabs[1];
  f.fail("b");
  expect(await f.workspace.reloadTab(b)).toBe(false);
  expect(f.workspace.getSnapshot().tabs[1]).toEqual(before);
  expect(f.session.getSnapshot().active?.id).toBe("b");
  f.fail("");
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(await f.workspace.reloadTab(b)).toBe(false);
  const openCalls = vi.mocked(f.adapter.openAudio).mock.calls.length;
  expect(await f.workspace.reloadTab(a)).toBe(true);
  expect(f.adapter.openAudio).toHaveBeenCalledTimes(openCalls);
  expect(f.session.getSnapshot().draft).toBeDefined();
  expect(f.workspace.getSnapshot().activeId).toBe(b);
});

it("allows unlimited repeated sources and retains shared file identities when closing a range", async () => {
  const f = await fixture();
  for (let i = 0; i < 15; i++)
    expect(await f.workspace.openSource(["a"], "same")).toBe(true);
  const ids = f.workspace.getSnapshot().tabs.map((t) => t.id);
  expect(new Set(ids).size).toBe(15);
  await f.workspace.closeTab(ids[10], "left");
  expect(f.workspace.getSnapshot().tabs.map((t) => t.id)).toEqual(
    ids.slice(10),
  );
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(
    ["a"],
    expect.any(Array),
  );
  await f.workspace.closeTab(ids[12], "right");
  expect(f.workspace.getSnapshot().activeId).toBe(ids[12]);
  await f.workspace.closeTab(ids[11], "others");
  expect(f.workspace.getSnapshot().tabs.map((t) => t.id)).toEqual([ids[11]]);
  await f.workspace.closeTab(ids[11], "all");
  expect(f.workspace.getSnapshot().tabs).toEqual([]);
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith([], expect.any(Array));
});

it("batch close protects drafts and rolls back all tabs if replacement audio fails", async () => {
  const f = await fixture();
  for (const id of ["a", "b", "c"]) await f.workspace.openSource([id], id);
  const ids = f.workspace.getSnapshot().tabs.map((t) => t.id);
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(await f.workspace.closeTab(ids[0], "all")).toBe(false);
  expect(f.workspace.getSnapshot().tabs).toHaveLength(3);
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  f.fail("a");
  expect(await f.workspace.closeTab(ids[0], "others")).toBe(false);
  expect(f.workspace.getSnapshot().tabs.map((t) => t.id)).toEqual(ids);
  expect(f.workspace.getSnapshot().activeId).toBe(ids[2]);
  expect(f.session.getSnapshot().active?.id).toBe("c");
});
async function fixture(selection?: { autoSelectAnnotation: boolean; autoSelectOrdinal: number }) {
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
    // These workspace fixtures represent existing, explicitly bound workspaces.
    activateTemplate: async () => ({ template: (await client.bootstrap()).template, bound: true }),
    bootstrap: async () => {
      const boot = await client.bootstrap();
      return { ...boot, ioCapabilities: ioCapabilities(17), config: { ...boot.config,
        annotation: { timePrecision: "milliseconds", ...boot.config.annotation, ...selection },
      } };
    },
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
it.each([true, false])("opens the configured annotation by table number with fallback and empty files, enabled=%s", async enabled => {
  const { session, workspace, adapter } = await fixture({ autoSelectAnnotation: enabled, autoSelectOrdinal: 2 });
  const rows = [{ start_sec: "4", end_sec: "5" }, { start_sec: "1", end_sec: "2" }];
  vi.mocked(adapter.openAudio).mockImplementation(async id => {
    const opened = await client.openAudio(id);
    return { ...opened, document: { ...opened.document!, rows: rows.slice(0, id === "a" ? 2 : id === "b" ? 1 : 0) } };
  });
  expect(await workspace.openSource(["a", "b", "c"], "test")).toBe(true);
  const tab = workspace.getSnapshot().activeId!;
  expect(session.getSnapshot()).toMatchObject({ selected: enabled ? 1 : null, selection: enabled ? [1, 2] : [0, 0] });
  await workspace.openFile(tab, "b");
  expect(session.getSnapshot()).toMatchObject({ selected: enabled ? 0 : null, selection: enabled ? [4, 5] : [0, 0] });
  await workspace.openFile(tab, "c");
  expect(session.getSnapshot()).toMatchObject({ selected: null, selection: [0, 0] });
});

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
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(
    ["a"],
    expect.any(Array),
  );
  await f.workspace.closeTab(second);
  expect(f.session.getSnapshot().files).toEqual([]);
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith([], expect.any(Array));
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
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(
    ["a"],
    expect.any(Array),
  );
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
  expect(f.adapter.importLocal).toHaveBeenLastCalledWith(["folder"], expect.any(Function));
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

it("opens only the target file without a source read or slow feedback on fast navigation", async () => {
  vi.useFakeTimers();
  try {
    const f = await fixture();
    await f.workspace.openSource(["a", "b"], "first");
    const id = f.workspace.getSnapshot().activeId!;
    const slow: string[] = [];
    const stop = f.session.subscribe(() => {
      const opening = f.session.getSnapshot().opening;
      if (opening?.slow) slow.push(opening.file.id);
    });
    const switching = f.workspace.openFile(id, "b");
    expect(f.workspace.getSnapshot()).toMatchObject({
      busy: true,
      operation: "navigation",
    });
    expect(f.session.getSnapshot().opening).toMatchObject({
      file: { id: "b" },
      slow: false,
    });
    expect(await switching).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(slow).toEqual([]);
    expect(f.session.getSnapshot().opening).toBeUndefined();
    expect(f.workspace.getSnapshot().operation).toBeUndefined();
    expect(f.adapter.importLocal).toHaveBeenCalledTimes(1);
    expect(f.adapter.openAudio).toHaveBeenLastCalledWith("b");
    expect(vi.getTimerCount()).toBe(0);
    stop();
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])(
  "retains previous audio during slow navigation and clears feedback on failure=%s",
  async (fail) => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      await f.workspace.openSource(["a", "b"], "first");
      const before = f.session.getSnapshot();
      const id = f.workspace.getSnapshot().activeId!;
      let resolve!: (
        value: Awaited<ReturnType<DesktopClient["openAudio"]>>,
      ) => void;
      let reject!: (error: Error) => void;
      vi.mocked(f.adapter.openAudio).mockImplementationOnce(
        () =>
          new Promise((yes, no) => {
            resolve = yes;
            reject = no;
          }),
      );
      const switching = f.workspace.openFile(id, "b");
      await vi.advanceTimersByTimeAsync(199);
      expect(f.session.getSnapshot().opening?.slow).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.session.getSnapshot()).toMatchObject({
        phase: "loading",
        opening: { file: { id: "b" }, slow: true },
      });
      expect(f.session.getSnapshot().opened).toBe(before.opened);
      expect(f.session.getSnapshot().active).toBe(before.active);
      expect(await f.workspace.openFile(id, "b")).toBe(false);
      if (fail) reject(new Error("decode failed"));
      else resolve(await client.openAudio("b"));
      expect(await switching).toBe(!fail);
      expect(f.session.getSnapshot().opening).toBeUndefined();
      expect(f.workspace.getSnapshot()).toMatchObject({
        busy: false,
        operation: undefined,
      });
      if (fail) {
        expect(f.session.getSnapshot().opened).toBe(before.opened);
        expect(f.session.getSnapshot().active).toBe(before.active);
        expect(f.workspace.getSnapshot().error).toContain("decode failed");
      } else expect(f.session.getSnapshot().active?.id).toBe("b");
      await vi.advanceTimersByTimeAsync(500);
      expect(f.session.getSnapshot().opening).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("distinguishes source import/reload from navigation, including background reload", async () => {
  const f = await fixture();
  const observed: (string | undefined)[] = [];
  f.workspace.subscribe(() => {
    if (f.workspace.getSnapshot().busy)
      observed.push(f.workspace.getSnapshot().operation);
  });
  await f.workspace.openSource(["a", "b"], "first");
  expect(new Set(observed)).toEqual(new Set(["source"]));
  const id = f.workspace.getSnapshot().activeId!;
  observed.length = 0;
  await f.workspace.reloadTab(id);
  expect(new Set(observed)).toEqual(new Set(["source"]));
  observed.length = 0;
  await f.workspace.openFile(id, "b");
  await f.workspace.visit(-1);
  expect(new Set(observed)).toEqual(new Set(["navigation"]));
  await f.workspace.openSource(["c"], "second");
  observed.length = 0;
  await f.workspace.reloadTab(id);
  expect(observed).toEqual([]);
  await f.workspace.switchTab(id);
  expect(new Set(observed)).toEqual(new Set(["navigation"]));
});

it("switches workspace template bindings and restores the prior template when audio fails", async () => {
  const f = await fixture();
  const initial = f.session.getSnapshot().boot!.template;
  f.adapter.activateTemplate = vi.fn(async (workspace) => ({
    template: { ...initial, id: workspace, revision: 1 }, bound: true,
  }));
  await f.workspace.openSource(["a"], "first");
  const first = f.session.getSnapshot().boot!.template;
  f.fail("b");
  expect(await f.workspace.openSource(["b"], "second")).toBe(false);
  expect(f.session.getSnapshot().boot!.template).toEqual(first);
  expect(f.session.getSnapshot().active!.id).toBe("a");
  f.fail("");
  await f.workspace.openSource(["b"], "second");
  expect(f.session.getSnapshot().boot!.template.id).toBe('["b"]');
});

it("tracks the last successfully annotated file separately in each workspace", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "first");
  f.workspace.recordAnnotation("a");
  await f.workspace.openSource(["b"], "second");
  f.workspace.recordAnnotation("missing");
  expect(f.workspace.getSnapshot().tabs.map((t) => t.lastAnnotatedId)).toEqual([
    "a",
    undefined,
  ]);
  f.workspace.recordAnnotation("b");
  expect(f.workspace.getSnapshot().tabs.map((t) => t.lastAnnotatedId)).toEqual([
    "a",
    "b",
  ]);
});

it("removes only the clicked workspace row, retaining shared identities and the current editor", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  await f.workspace.openSource(["a", "b", "c"], "second");
  const id = f.workspace.getSnapshot().activeId!;
  f.session.setSelection([1, 2]);
  f.workspace.updateView([1, 5]);
  const opened = f.session.getSnapshot().opened;
  const opens = vi.mocked(f.adapter.openAudio).mock.calls.length;
  const stops = vi.mocked(f.adapter.stop).mock.calls.length;
  expect(await f.workspace.removeFile(id, "b")).toBe(true);
  expect(f.workspace.getSnapshot().tabs.map(tab => tab.files.map(file => file.id)))
    .toEqual([["a", "b"], ["a", "c"]]);
  expect(f.session.getSnapshot().opened).toBe(opened);
  expect(f.session.getSnapshot().selection).toEqual([1, 2]);
  expect(f.adapter.openAudio).toHaveBeenCalledTimes(opens);
  expect(f.adapter.stop).toHaveBeenCalledTimes(stops);
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith(["a", "b", "c"], expect.any(Array));
});

it("removes the active row using its visible neighbor, prunes history and clears the last editor", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b", "c"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  await f.workspace.openFile(id, "b");
  f.workspace.recordAnnotation("b");
  expect(await f.workspace.removeFile(id, "b", "a")).toBe(true);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.workspace.getSnapshot().tabs[0].visits).not.toContain("b");
  expect(f.workspace.getSnapshot().tabs[0].deletedRecent).toMatchObject({ reason: "removed", file: { id: "b", ordinal: 2 } });
  expect(f.workspace.getSnapshot().tabs[0].lastAnnotatedId).toBeUndefined();
  await f.workspace.removeFile(id, "a");
  expect(f.session.getSnapshot().active?.id).toBe("c");
  await f.workspace.removeFile(id, "c");
  expect(f.workspace.getSnapshot().tabs).toHaveLength(1);
  expect(f.workspace.getSnapshot().tabs[0].files).toEqual([]);
  expect(f.session.getSnapshot().active).toBeUndefined();
  expect(f.session.getSnapshot().opened).toBeUndefined();
  expect(f.adapter.retainLocal).toHaveBeenLastCalledWith([], expect.any(Array));
});

it("preserves the list, active audio and drafts when removal cannot complete", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(await f.workspace.removeFile(id, "a")).toBe(false);
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  f.fail("b");
  expect(await f.workspace.removeFile(id, "a")).toBe(false);
  expect(f.workspace.getSnapshot().tabs[0].files.map(file => file.id)).toEqual(["a", "b"]);
  expect(f.session.getSnapshot().files.map(file => file.id)).toEqual(["a", "b"]);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.workspace.getSnapshot().error).toBe("decode failed");
});

it("uses descending order when no visible neighbor remains and reload restores the source list", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b", "c"], "first");
  const id = f.workspace.getSnapshot().activeId!;
  f.workspace.updateTab({ ascending: false });
  await f.workspace.openFile(id, "b");
  await f.workspace.removeFile(id, "b");
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.workspace.getSnapshot().tabs[0].sourcePaths).toEqual(["a", "b", "c"]);
  await f.workspace.reloadTab(id);
  expect(f.workspace.getSnapshot().tabs[0].files.map(file => file.id)).toEqual(["a", "b", "c"]);
});

it("restores latest annotation per source after a new workspace session, independently of visits", async () => {
  const f = await fixture();
  f.adapter.latestAnnotated = vi.fn(async ids => ids.includes("b") ? "b" : null);
  await f.workspace.openSource(["a", "b"], "source");
  expect(f.workspace.getSnapshot().tabs[0].lastAnnotatedId).toBe("b");
  await f.workspace.openSource(["c"], "other");
  expect(f.workspace.getSnapshot().tabs[1].lastAnnotatedId).toBeUndefined();
  const restarted = new WorkspaceSession(f.adapter, f.session);
  await restarted.openSource(["a", "b"], "source");
  expect(restarted.getSnapshot().tabs[0].lastAnnotatedId).toBe("b");
  expect(f.adapter.latestAnnotated).toHaveBeenLastCalledWith(["a", "b"]);
});

it('plans the entire active workspace despite visible filters and publishes revisions only after durable migration',async()=>{
 const f=await fixture();await f.workspace.openSource(['a','b','c'],'target');await f.workspace.openSource(['other'],'other');
 const target=f.workspace.getSnapshot().tabs[0];await f.workspace.switchTab(target.id);
 const template=f.session.getSnapshot().boot!.template;
 const plan={id:'plan',renames:[{from:'wake_word',to:'word'}],files:3,backupBytes:10,stagedBytes:10,unmappedOld:[],unmappedNew:[],template};
 f.adapter.planTemplateMigration=vi.fn().mockResolvedValue(plan);
 const result={template,config:f.session.getSnapshot().boot!.config,document:f.session.getSnapshot().opened!.document,documentError:null};
 f.adapter.applyTemplateMigration=vi.fn().mockRejectedValueOnce({code:'MigrationRolledBack',message:'restored'}).mockResolvedValueOnce(result);
 const request={candidate:template,expectedRevision:1};await f.workspace.planTemplateMigration(request);
 expect(f.adapter.planTemplateMigration).toHaveBeenCalledWith(JSON.stringify(['a','b','c']),['a','b','c'],request,expect.any(Object));
 const before=f.workspace.getSnapshot().tabs.map(t=>t.revision);
 await expect(f.workspace.applyTemplateMigration('plan')).rejects.toMatchObject({code:'MigrationRolledBack'});
 expect(f.workspace.getSnapshot().tabs.map(t=>t.revision)).toEqual(before);
 await f.workspace.planTemplateMigration(request);await f.workspace.applyTemplateMigration('plan');expect(f.workspace.getSnapshot().tabs.map(t=>t.revision)).toEqual(before.map(v=>v+1));
});

it('refuses a confirmed migration plan after switching to another workspace',async()=>{
 const f=await fixture();await f.workspace.openSource(['a'],'first');const first=f.workspace.getSnapshot().activeId!;await f.workspace.openSource(['b'],'second');const second=f.workspace.getSnapshot().activeId!;await f.workspace.switchTab(first);
 const template=f.session.getSnapshot().boot!.template;f.adapter.planTemplateMigration=vi.fn().mockResolvedValue({id:'scope-plan',renames:[],files:0,backupBytes:0,stagedBytes:0,unmappedOld:[],unmappedNew:[],template});f.adapter.applyTemplateMigration=vi.fn();
 await f.workspace.planTemplateMigration({template:{id:template.id,revision:template.revision??1},expectedRevision:1});await f.workspace.switchTab(second);
 await expect(f.workspace.applyTemplateMigration('scope-plan')).rejects.toMatchObject({code:'MigrationScope'});expect(f.adapter.applyTemplateMigration).not.toHaveBeenCalled();
});

it("reports import stages and ignores late progress after success, failure and a later attempt", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "existing");
  const files = f.workspace.getSnapshot().tabs[0].files;
  const callbacks: Array<NonNullable<Parameters<DesktopClient["importLocal"]>[1]>> = [];
  let finish!: (files: FileItem[]) => void;
  vi.mocked(f.adapter.importLocal).mockImplementation((_paths, notify) => {
    callbacks.push(notify!);
    return new Promise(resolve => { finish = resolve; });
  });
  const opening = f.workspace.openSource(["b"], "new folder");
  expect(f.workspace.getSnapshot()).toMatchObject({ busy: true, sourceName: "new folder", sourceProgress: { phase: "scanning", total: null } });
  callbacks[0]({ phase: "reading", completed: 12, total: 40, discovered: 40 });
  expect(f.workspace.getSnapshot().sourceProgress).toMatchObject({ completed: 12, total: 40 });
  const openAudio = f.adapter.openAudio;
  let finishAudio!: (value: Awaited<ReturnType<DesktopClient["openAudio"]>>) => void;
  f.adapter.openAudio = vi.fn(() => new Promise<Awaited<ReturnType<DesktopClient["openAudio"]>>>(resolve => { finishAudio = resolve; }));
  finish([{ ...files[0], id: "b", name: "b.wav" }]);
  await vi.waitFor(() => expect(f.workspace.getSnapshot().sourceProgress?.phase).toBe("opening"));
  callbacks[0]({ phase: "reading", completed: 39, total: 40, discovered: 40 });
  expect(f.workspace.getSnapshot().sourceProgress?.phase).toBe("opening");
  finishAudio(await openAudio("b"));
  expect(await opening).toBe(true);
  expect(f.workspace.getSnapshot().sourceProgress).toBeUndefined();
  f.adapter.openAudio = openAudio;
  const previous = f.workspace.getSnapshot().tabs;
  const failed = f.workspace.openSource(["bad"], "failure");
  callbacks[0]({ phase: "indexing", completed: 40, total: 40, discovered: 40 });
  expect(f.workspace.getSnapshot().sourceProgress?.phase).toBe("scanning");
  f.fail("bad");
  finish([{ ...files[0], id: "bad" }]);
  expect(await failed).toBe(false);
  callbacks[1]({ phase: "reading", completed: 1, total: 1, discovered: 1 });
  expect(f.workspace.getSnapshot()).toMatchObject({ busy: false, sourceProgress: undefined, sourceName: undefined, tabs: previous });
});

it("shows background reload progress without changing the active workspace or its draft", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "background");
  const target = f.workspace.getSnapshot().tabs[0];
  await f.workspace.openSource(["b"], "active");
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  const draft = f.session.getSnapshot().draft;
  expect(draft).toBeDefined();
  let finish!: (files: FileItem[]) => void;
  vi.mocked(f.adapter.importLocal).mockImplementation((_paths, progress) => {
    progress?.({ phase: "reading", completed: 2, total: 8, discovered: 8 });
    return new Promise(resolve => { finish = resolve; });
  });
  const reload = f.workspace.reloadTab(target.id);
  expect(f.workspace.getSnapshot()).toMatchObject({ busy: false, reloadingId: target.id, sourceName: "background", sourceProgress: { completed: 2, total: 8 } });
  finish(target.files);
  expect(await reload).toBe(true);
  expect(f.session.getSnapshot()).toMatchObject({ draft, active: { id: "b" } });
  expect(f.workspace.getSnapshot().sourceProgress).toBeUndefined();
});

it("preserves native error messages for workspace toasts instead of object coercion", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "existing");
  const previous = f.workspace.getSnapshot().tabs;
  vi.mocked(f.adapter.importLocal).mockRejectedValueOnce({ code: "Io", message: "无法读取目录：权限不足" });
  expect(await f.workspace.openSource(["denied"], "denied")).toBe(false);
  expect(f.workspace.getSnapshot().error).toBe("无法读取目录：权限不足");
  expect(f.workspace.getSnapshot().tabs).toEqual(previous);
});

const deletionPlan = { path: "/fixture/a.txt", name: "a.txt", exists: true, bytes: 10, revision: "saved" };
it.each(["a", "b"])("deletes %s annotations without removing audio and updates shared workspace summaries", async fileId => {
  const f = await fixture();
  const baseOpen = f.adapter.openAudio;
  f.adapter.openAudio = async id => ({ ...await baseOpen(id), document: { fields: ["start_sec"], rows: [{start_sec:"0"}], revision: "saved" } });
  await f.workspace.openSource(["a", "b"], "first");
  await f.workspace.openSource(["a", "b"], "second");
  const active = f.workspace.getSnapshot().activeId!;
  f.workspace.recordAnnotation(fileId);
  const opened = f.session.getSnapshot().opened;
  const version = f.session.getSnapshot().documentVersion;
  f.adapter.deleteAnnotationFile = vi.fn(async () => ({ document: { fields: ["start_sec"], rows: [], revision: "empty" }, warnings: [] }));
  await f.workspace.deleteAnnotationFile(active, fileId, deletionPlan);
  expect(f.adapter.deleteAnnotationFile).toHaveBeenCalledExactlyOnceWith(fileId, deletionPlan, fileId === "a" ? 1 : 2);
  expect(f.workspace.getSnapshot().tabs.find(t => t.id === active)?.deletedRecent).toMatchObject({ reason: "annotation", file: { id: fileId } });
  expect(f.session.getSnapshot().counts[fileId]).toBe(0);
  expect(f.session.getSnapshot().documentVersion).toBe(version + 1);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  if (fileId === "a") { expect(f.session.getSnapshot().opened?.document?.rows).toEqual([]); expect(f.session.getSnapshot().canUndo).toBe(false); }
  else expect(f.session.getSnapshot().opened).toBe(opened);
  for (const tab of f.workspace.getSnapshot().tabs) {
    expect(tab.files).toHaveLength(2);
    expect(tab.files.find(file => file.id === fileId)?.summary?.rows).toBe(0);
    expect(tab.lastAnnotatedId).not.toBe(fileId);
  }
});
it("keeps the prior state on deletion conflict and refuses stale workspaces or drafts", async () => {
  const f = await fixture(); await f.workspace.openSource(["a"], "first");
  const tabId = f.workspace.getSnapshot().activeId!;
  const opened = f.session.getSnapshot().opened;
  const tabs = f.workspace.getSnapshot().tabs;
  f.adapter.deleteAnnotationFile = vi.fn().mockRejectedValue({ code: "Conflict", message: "文件已变化" });
  await expect(f.workspace.deleteAnnotationFile(tabId, "a", deletionPlan)).rejects.toThrow("文件已变化");
  expect(f.session.getSnapshot().opened).toBe(opened);
  expect(f.workspace.getSnapshot().tabs).toBe(tabs);
  f.session.setSelection([0, 1]); f.session.beginEdit();
  await expect(f.workspace.deleteAnnotationFile(tabId, "a", deletionPlan)).rejects.toThrow();
  expect(f.session.getSnapshot().draft).toBeDefined();
  expect(f.adapter.deleteAnnotationFile).toHaveBeenCalledTimes(1);
  f.session.cancelDraft();
  await f.workspace.openSource(["b"], "second");
  await expect(f.workspace.deleteAnnotationFile(tabId, "a", deletionPlan)).rejects.toThrow("工作区已切换");
  expect(f.adapter.deleteAnnotationFile).toHaveBeenCalledTimes(1);
});

it("opens the complete catalog before summaries and hydrates without changing the draft or file scope", async () => {
  const f = await fixture();
  const files: FileItem[] = Array.from({ length: 600 }, (_, i) => ({id: `lazy-${i}`, name: `${i}.wav`, path: `/${i}.wav`, sourceId: "test", summaryPending: true}));
  vi.mocked(f.adapter.importLocal).mockResolvedValue(files);
  const pending: { ids: string[]; finish: (files: FileItem[]) => void }[] = [];
  f.adapter.readFileSummaries = vi.fn((_workspace: string, ids: string[]) => new Promise<FileItem[]>(resolve => pending.push({ ids, finish: resolve })));
  expect(await f.workspace.openSource(["lazy"], "lazy")).toBe(true);
  expect(f.workspace.getSnapshot().busy).toBe(false);
  expect(f.workspace.getSnapshot().tabs[0].files).toHaveLength(600);
  expect(f.session.getSnapshot().counts["lazy-1"]).toBeUndefined();
  expect(pending).toHaveLength(3);
  expect(pending.every(batch => batch.ids.length <= 256)).toBe(true);
  const scope = f.session.getSnapshot().files;
  f.session.setSelection([1, 2]); f.session.beginEdit();
  const draft = f.session.getSnapshot().draft;
  const respond = (batch: typeof pending[number]) => batch.finish(batch.ids.map(id => ({ ...files.find(file => file.id === id)!, summary: { rows: 3, duration: 5, error: null } })));
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
  try {
    respond(pending[0]);
    await vi.waitFor(() => expect(f.session.getSnapshot().counts["lazy-1"]).toBe(3));
    expect(f.workspace.getSnapshot().summaryProgress?.completed).toBeLessThan(600);
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    respond(pending[2]); respond(pending[1]);
    await vi.waitFor(() => expect(f.workspace.getSnapshot().summaryProgress).toBeUndefined());
    expect(f.session.getSnapshot().counts["lazy-599"]).toBe(3);
    expect(f.session.getSnapshot().files).toBe(scope);
    expect(f.session.getSnapshot().draft).toBe(draft);
    expect(f.session.getSnapshot().selection).toEqual([1, 2]);
    expect(f.workspace.getSnapshot().tabs[0].files.every(file => !file.summaryPending)).toBe(true);
  } finally { clock.mockRestore(); f.workspace.dispose(); }
});

it("reuses in-flight summaries during file and history navigation and preserves new file data", async () => {
  const { adapter, workspace, session } = await fixture();
  const files = ["a", "b", "c"].map(id => ({ id, name: id, path: id, sourceId: "local", summaryPending: true }));
  vi.mocked(adapter.importLocal).mockResolvedValue(files);
  let finish!: (items: FileItem[]) => void;
  adapter.readFileSummaries = vi.fn(() => new Promise<FileItem[]>(resolve => { finish = resolve; }));
  await workspace.openSource(["dir"], "dir");
  const tab = workspace.getSnapshot().activeId!;
  let unblock!: () => void;
  vi.mocked(adapter.openAudio).mockImplementationOnce(async id => {
    await new Promise<void>(resolve => { unblock = resolve; });
    return client.openAudio(id);
  });
  const navigating = workspace.openFile(tab, "b");
  finish(files.slice(1).map(file => ({ ...file, summary: { rows: 7, duration: 8, error: null } })));
  await vi.waitFor(() => expect(session.getSnapshot().counts.c).toBe(7));
  unblock();
  expect(await navigating).toBe(true);
  expect(session.getSnapshot().counts.b).toBe(0);
  expect(workspace.getSnapshot().tabs[0].files[2].summary?.rows).toBe(7);
  await workspace.visit(-1);
  expect(session.getSnapshot().counts.c).toBe(7);
  expect(adapter.readFileSummaries).toHaveBeenCalledTimes(1);
  expect(await workspace.removeFile(tab, "b")).toBe(true);
  expect(session.getSnapshot().counts.c).toBe(7);
  expect(workspace.getSnapshot().tabs[0].files.map(file => file.ordinal)).toEqual([1, 3]);
});

it("discards late summary batches after switching and resumes only unknown files on return", async () => {
  const f = await fixture();
  vi.mocked(f.adapter.importLocal).mockImplementation(async paths => paths.map(id => ({id, name:id, path:`/${id}.wav`, sourceId:"test", summaryPending:true})));
  const pending: { ids: string[]; finish: (files: FileItem[]) => void }[] = [];
  f.adapter.readFileSummaries = vi.fn((_workspace: string, ids: string[]) => new Promise<FileItem[]>(resolve => pending.push({ids, finish:resolve})));
  await f.workspace.openSource(["old-active", "old-background"], "old");
  const oldId = f.workspace.getSnapshot().activeId!;
  await f.workspace.openSource(["new-active"], "new");
  pending[0].finish([{id:"old-background", name:"old", path:"/old.wav", sourceId:"test", summary:{rows:99,duration:8,error:null}}]);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(f.session.getSnapshot().counts["old-background"]).toBeUndefined();
  expect(f.workspace.getSnapshot().tabs[0].files[1].summaryPending).toBe(true);
  await f.workspace.switchTab(oldId);
  expect(pending).toHaveLength(2);
  expect(pending[1].ids).toEqual(["old-background"]);
  f.workspace.dispose(); pending[1].finish([]);
});

it("leaves the usable workspace and exposes summary failures without marking unread files pending annotation", async () => {
  const f = await fixture();
  vi.mocked(f.adapter.importLocal).mockResolvedValue(["first", "unknown"].map(id => ({id,name:id,path:`/${id}.wav`,sourceId:"test",summaryPending:true})));
  f.adapter.readFileSummaries = vi.fn().mockRejectedValue(new Error("disk unavailable"));
  expect(await f.workspace.openSource(["lazy"], "lazy")).toBe(true);
  await vi.waitFor(() => expect(f.workspace.getSnapshot().warning).toContain("disk unavailable"));
  expect(f.workspace.getSnapshot().summaryProgress).toBeUndefined();
  expect(f.session.getSnapshot().counts.unknown).toBeUndefined();
  expect(f.session.getSnapshot().active?.id).toBe("first");
  f.workspace.dispose();
});

it.each([1, 4, 16])("uses saved catalog concurrency %s for real summary requests", async concurrency => {
  const f = await fixture();
  await f.workspace.configure({ ...f.session.getSnapshot().boot!.config, performance: { catalogConcurrency: concurrency } });
  const files: FileItem[] = Array.from({ length: 5000 }, (_, i) => ({id: `bulk-${i}`, name:`${i}.wav`,path:`/${i}.wav`,sourceId:"test",summaryPending:true}));
  vi.mocked(f.adapter.importLocal).mockResolvedValue(files);
  const pending: (() => void)[] = [];
  f.adapter.readFileSummaries = vi.fn(() => new Promise<FileItem[]>(resolve => pending.push(() => resolve([]))));
  await f.workspace.openSource(["bulk"], "bulk");
  expect(pending).toHaveLength(concurrency);
  f.workspace.dispose(); pending.forEach(finish => finish());
});


it("coalesces large catalog progress while still publishing the final summaries", async () => {
  const f = await fixture();
  await f.workspace.configure({ ...f.session.getSnapshot().boot!.config, performance: { catalogConcurrency: 1 } });
  const files: FileItem[] = Array.from({ length: 5000 }, (_, i) => ({ id: `progress-${i}`, name: `${i}.wav`, path: `/${i}.wav`, sourceId: "test", summaryPending: true }));
  vi.mocked(f.adapter.importLocal).mockResolvedValue(files);
  let now = 10000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const publications: number[] = [];
  f.adapter.readFileSummaries = vi.fn(async (_workspace: string, ids: string[]) => {
    now += 100;
    return ids.map(id => ({ ...files[Number(id.slice("progress-".length))], summary: { rows: 2, duration: 5, error: null } }));
  });
  const unsubscribe = f.workspace.subscribe(() => {
    const progress = f.workspace.getSnapshot().summaryProgress;
    if (progress && progress.completed !== publications.at(-1)) publications.push(progress.completed);
  });
  try {
    expect(await f.workspace.openSource(["progress"], "progress")).toBe(true);
    await vi.waitFor(() => expect(f.session.getSnapshot().counts["progress-4999"]).toBe(2));
    expect(publications.length).toBeLessThanOrEqual(5);
    expect(f.workspace.getSnapshot().summaryProgress).toBeUndefined();
    expect(f.workspace.getSnapshot().tabs[0].files.every(file => !file.summaryPending)).toBe(true);
  } finally { clock.mockRestore(); unsubscribe(); f.workspace.dispose(); }
});

it("preserves native configuration error text through template migration planning and retry", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a"], "target");
  const template = f.session.getSnapshot().boot!.template;
  const error = { code: "InvalidConfiguration", message: "配置不符合 schema：/unexpected (additionalProperties)" };
  f.adapter.planTemplateMigration = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce({
    id: "retry-plan", renames: [], files: 0, backupBytes: 0, stagedBytes: 0,
    unmappedOld: [], unmappedNew: [], template,
  });
  const request = { candidate: template, expectedRevision: 1 };
  const before = f.workspace.getSnapshot().tabs;
  await expect(f.workspace.planTemplateMigration(request)).rejects.toEqual(error);
  expect(f.workspace.getSnapshot()).toMatchObject({ busy: false, error: error.message, tabs: before });
  expect(f.session.getSnapshot().error?.message).toBe(error.message);
  expect((await f.workspace.planTemplateMigration(request)).id).toBe("retry-plan");
  expect(f.workspace.getSnapshot().error).toBe("");
});
it.each([false, true])("refreshes the next annotation source after deleting output, including read failure (%s)", async failed => {
  const f = await fixture(); await f.workspace.openSource(["a"], "first");
  const tab = f.workspace.getSnapshot().activeId!;
  f.adapter.deleteAnnotationFile = async () => ({ document: { fields: ["start_sec"], rows: failed ? [] : [{ start_sec: "1" }], revision: "next-source" }, documentError: failed ? "读取位置存在多个同名标注" : null, warnings: ["已删除指定输出"] });
  await f.workspace.deleteAnnotationFile(tab, "a", deletionPlan);
  expect(f.session.getSnapshot().counts.a).toBe(failed ? 0 : 1);
  expect(f.workspace.getSnapshot().tabs[0].files[0].summary?.rows).toBe(failed ? 0 : 1);
  expect(f.session.getSnapshot().opened?.documentError).toBe(failed ? "读取位置存在多个同名标注" : null);
  if (failed) expect(f.session.getSnapshot().opened?.document).toBeNull();
});


it("keeps the latest saved annotation date across overlapping workspaces and ignores late reads", async () => {
  const f = await fixture();
  await f.workspace.openSource(["a", "b"], "first");
  await f.workspace.openSource(["a"], "second");
  const file = f.workspace.getSnapshot().tabs[1].files[0];
  const pending: ((items: FileItem[]) => void)[] = [];
  f.adapter.readFileSummaries = vi.fn(() => new Promise<FileItem[]>(resolve => pending.push(resolve)));
  const first = f.workspace.recordAnnotation("a");
  const latest = f.workspace.recordAnnotation("a");
  const response = (timestamp: number): FileItem[] => [{ ...file, summary: { rows: 99, duration: 8, error: null, annotationModifiedMs: timestamp } }];
  pending[1](response(2000));
  expect(await latest).toBe(2000);
  await vi.waitFor(() => expect(f.workspace.getSnapshot().tabs[0].files[0].summary?.annotationModifiedMs).toBe(2000));
  pending[0](response(1000));
  expect(await first).toBeUndefined();
  for (const tab of f.workspace.getSnapshot().tabs) {
    expect(tab.files.find(item => item.id === "a")?.summary).toMatchObject({ annotationModifiedMs: 2000, rows: 0 });
  }
  f.workspace.recordAnnotation("a");
  f.workspace.dispose();
  pending[2](response(3000));
  await Promise.resolve();
  expect(f.workspace.getSnapshot().tabs[0].files[0].summary?.annotationModifiedMs).toBe(2000);
});

it("prepares only a decoded same-catalog switch before publishing it and reuses unchanged catalog facts", async () => {
  const { adapter, session, fail } = await fixture();
  const prepare = vi.fn(() => session.getSnapshot().active?.id);
  const workspace = new WorkspaceSession(adapter, session, prepare);
  await workspace.openSource(["a", "b", "c"], "dir");
  const tab = workspace.getSnapshot().activeId!;
  expect(prepare).not.toHaveBeenCalled();
  await workspace.openFile(tab, "b");
  expect(prepare).toHaveBeenCalledWith("b", session.getSnapshot().opened!.audio);
  expect(prepare).toHaveLastReturnedWith("a");
  const before = session.getSnapshot();
  await workspace.openFile(tab, "a");
  const after = session.getSnapshot();
  expect(after.counts).toBe(before.counts);
  expect(after.durations).toBe(before.durations);
  expect(after.fileErrors).toBe(before.fileErrors);
  fail("c");
  expect(await workspace.openFile(tab, "c")).toBe(false);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(session.getSnapshot().active?.id).toBe("a");
  workspace.dispose();
});
