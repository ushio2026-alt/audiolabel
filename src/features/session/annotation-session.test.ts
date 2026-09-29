import { expect, it, vi } from "vitest";
import { AnnotationSession } from "./annotation-session";
import { client } from "../../lib/desktop";
import type { DesktopClient, LabelDocument, Row } from "../../lib/contracts";

async function fixture(channels = 1) {
  let document: LabelDocument = {
    fields: ["start_sec", "end_sec", "duration_sec", "legacy"],
    rows: [],
    revision: "0",
  };
  let fail = false;
  let serial = 0;
  const adapter: DesktopClient = {
    ...client,
    openAudio: async () => ({
      audio: {
        sampleRate: 16000,
        channels,
        frameCount: 160000,
        duration: 10,
        peaks: [],
      },
      document: structuredClone(document),
      documentError: null,
    }),
    saveLabels: vi.fn(async (_id, revision, rows: Row[]) => {
      if (fail || revision !== document.revision)
        throw { code: "Conflict", message: "外部文件已更新" };
      document = {
        ...document,
        rows: structuredClone(rows),
        revision: String(++serial),
      };
      return { document: structuredClone(document), warnings: [] };
    }),
  };
  const session = new AnnotationSession(adapter);
  await session.initialize();
  await session.open({
    id: "a",
    name: "a.wav",
    path: "/a.wav",
    sourceId: "test",
  });
  return {
    session,
    adapter,
    saved: () => document,
    setFail: (v: boolean) => {
      fail = v;
    },
  };
}
it("validates at the interface and preserves a draft on failed writes", async () => {
  const f = await fixture();
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  f.session.updateDraft({ end: 1 });
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  f.session.updateDraft({ start: 1, end: 2 });
  f.setFail(true);
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.session.getSnapshot().draft?.start).toBe(1);
  expect(f.session.getSnapshot().canUndo).toBe(false);
  expect(f.saved().rows).toHaveLength(0);
});
it("commits undo/redo through revisions; failures never advance history", async () => {
  const f = await fixture();
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.saved().rows).toHaveLength(1);
  f.setFail(true);
  expect((await f.session.undo()).ok).toBe(false);
  expect(f.session.getSnapshot().canUndo).toBe(true);
  expect(f.saved().rows).toHaveLength(1);
  f.setFail(false);
  await f.session.undo();
  expect(f.saved().rows).toHaveLength(0);
  await f.session.redo();
  expect(f.saved().rows).toHaveLength(1);
  f.session.select(0);
  await f.session.removeSelected();
  expect(f.saved().rows).toHaveLength(0);
  await f.session.undo();
  expect(f.saved().rows).toHaveLength(1);
});
it("preserves unknown columns and blocks navigation while editing", async () => {
  const f = await fixture();
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  f.session.updateDraft({ field: "legacy", value: "untouched" });
  await f.session.submit();
  f.session.beginEdit(0);
  f.session.updateDraft({ field: "wake_word", value: "new" });
  expect(
    (
      await f.session.open({
        id: "b",
        name: "b.wav",
        path: "/b.wav",
        sourceId: "test",
      })
    ).ok,
  ).toBe(false);
  await f.session.submit();
  expect(f.saved().rows[0].legacy).toBe("untouched");
  expect(f.session.getSnapshot().active?.id).toBe("a");
});
it("keeps the current session when adding files and preserves it on failed removal", async () => {
  const f = await fixture();
  const current = f.session.getSnapshot().active!;
  f.adapter.importLocal = async () => [
    current,
    { id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" },
  ];
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  await f.session.submit();
  await f.session.import(["/b.wav"]);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.session.getSnapshot().canUndo).toBe(true);
  f.adapter.removeLocal = async () => {
    throw new Error("catalog unavailable");
  };
  expect((await f.session.removeFile()).ok).toBe(false);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.session.getSnapshot().canUndo).toBe(true);
});
it("duplicates and splits through revision-protected history, preserving unknown fields", async () => {
  const f = await fixture();
  f.session.setSelection([1, 3]);
  f.session.beginEdit();
  f.session.updateDraft({ field: "legacy", value: "keep" });
  expect((await f.session.submit()).ok).toBe(true);
  f.session.select(0);
  expect((await f.session.duplicateSelected()).ok).toBe(true);
  expect(f.saved().rows).toHaveLength(2);
  f.session.select(0);
  expect((await f.session.splitSelected(2)).ok).toBe(true);
  expect(
    f
      .saved()
      .rows.map((r) => [Number(r.start_sec), Number(r.end_sec), r.legacy]),
  ).toEqual([
    [1, 2, "keep"],
    [2, 3, "keep"],
    [1, 3, "keep"],
  ]);
  await f.session.undo();
  expect(f.saved().rows).toHaveLength(2);
  f.session.select(0);
  f.setFail(true);
  expect((await f.session.splitSelected(2)).ok).toBe(false);
  expect(f.saved().rows).toHaveLength(2);
  expect(f.session.getSnapshot().selected).toBe(0);
  f.setFail(false);
  expect((await f.session.splitSelected(5)).ok).toBe(false);
});
it("does not clear a selected record when the selection did not change", async () => {
  const f = await fixture();
  f.session.setSelection([1.0000625, 2]);
  f.session.beginEdit();
  await f.session.submit();
  f.session.select(0);
  const selection = f.session.getSnapshot().selection;
  f.session.setSelection([...selection]);
  expect(f.session.getSnapshot().selected).toBe(0);
  expect(f.session.getSnapshot().selection).toEqual(selection);
});

it("exposes pending settings, rejects duplicate writes and clears loading after failure", async () => {
  const f = await fixture();
  let reject!: (reason: Error) => void;
  f.adapter.saveConfig = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  const before = f.session.getSnapshot().boot!.config;
  const pending = f.session.configure(before);
  expect(f.session.getSnapshot().configuring).toBe(true);
  expect((await f.session.configure(before)).ok).toBe(false);
  expect(f.adapter.saveConfig).toHaveBeenCalledTimes(1);
  reject(new Error("write unavailable"));
  expect((await pending).ok).toBe(false);
  expect(f.session.getSnapshot().configuring).toBe(false);
  expect(f.session.getSnapshot().boot!.config).toEqual(before);
  expect(f.session.getSnapshot().error?.message).toBe("write unavailable");
});

it("multichannel files remain viewable but cannot create annotation drafts", async () => {
  const f = await fixture(8);
  f.session.setSelection([1, 2]);
  expect(f.session.getSnapshot().selection).toEqual([1, 2]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().error?.message).toContain("单通道");
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
});

it("preserves saved settings on persistence failure and rejects shortcut conflicts before writing", async () => {
  const f = await fixture();
  const initial = f.session.getSnapshot().boot!.config;
  f.adapter.saveConfig = vi.fn(async () => {
    throw new Error("write failed");
  });
  expect(
    (await f.session.configure({ ...initial, shortcuts: { play: "KeyP" } })).ok,
  ).toBe(false);
  expect(f.session.getSnapshot().boot!.config).toEqual(initial);
  expect(
    (await f.session.configure({ ...initial, shortcuts: { play: "KeyB" } })).ok,
  ).toBe(false);
  expect(f.adapter.saveConfig).toHaveBeenCalledTimes(1);
  f.adapter.saveConfig = vi.fn(async () => {});
  expect(
    (await f.session.configure({ ...initial, shortcuts: { play: "KeyP" } })).ok,
  ).toBe(true);
  expect(f.session.getSnapshot().boot!.config.shortcuts.play).toBe("KeyP");
});

it('requires a nonempty time selection before opening a new annotation draft', async () => {
  const { session } = await fixture();
  session.beginEdit();
  expect(session.getSnapshot().draft).toBeUndefined();
  session.setSelection([2, 2]);
  session.beginEdit();
  expect(session.getSnapshot().draft).toBeUndefined();
  session.setSelection([2, 3]);
  session.beginEdit();
  expect(session.getSnapshot().draft?.end).toBe(3);
});
