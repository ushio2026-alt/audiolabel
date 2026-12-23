import { expect, it, vi } from "vitest";
import { AnnotationSession } from "./annotation-session";
import { client } from "../../lib/desktop";
import type { DesktopClient, LabelDocument, Row } from "../../lib/contracts";

async function fixture(channels = 1, quickSaveMode?: "direct" | "confirm") {
  let document: LabelDocument = {
    fields: ["start_sec", "end_sec", "duration_sec", "legacy"],
    rows: [],
    revision: "0",
  };
  let fail = false;
  let serial = 0;
  const adapter: DesktopClient = {
    ...client,
    bootstrap: async () => {
      const boot = structuredClone(await client.bootstrap());
      boot.config.annotation = { timePrecision: "milliseconds", ...boot.config.annotation };
      if (quickSaveMode) boot.config.annotation.quickSaveMode = quickSaveMode;
      else delete boot.config.annotation.quickSaveMode;
      return boot;
    },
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
it("compares all fields and both times with the values at opening, including preset overrides", async () => {
  const { session, adapter } = await fixture();
  session.setSelection([1, 2]);
  session.beginEdit(null, { wake_word: "预填" });
  session.updateDraft({ field: "wake_word", value: "预填 " });
  expect(session.getSnapshot().draft?.changed).toBe(true);
  session.updateDraft({ start: 1.2, end: 2.2 });
  session.updateDraft({ field: "wake_word", value: "预填" });
  expect(session.getSnapshot().draft?.changed).toBe(true);
  session.updateDraft({ end: 2 });
  expect(session.getSnapshot().draft?.changed).toBe(true);
  session.updateDraft({ start: 1 });
  expect(session.getSnapshot().draft?.changed).toBe(false);
  session.updateDraft({ field: "speaker_type", value: "成年女" });
  session.updateDraft({ field: "wake_word", value: "预填" });
  expect(session.getSnapshot().draft?.changed).toBe(true);
  session.updateDraft({ field: "speaker_type", value: "成年男" });
  expect(session.getSnapshot().draft?.changed).toBe(false);
  expect(adapter.saveLabels).not.toHaveBeenCalled();
});

it("compares multiselect choices as sets without treating similar text as an option list", async () => {
  const { session, adapter } = await fixture();
  const template = structuredClone(session.getSnapshot().boot!.template);
  template.fields.push({
    key: "tags", label: "标签", kind: "multiselect", required: false, default: "",
    options: ["A", "B"].map(value => ({ value, label: value })),
  });
  adapter.activateTemplate = async () => ({ template, bound: true });
  await session.useTemplate("work", ["a"]);
  session.setSelection([1, 2]);
  session.beginEdit();
  session.updateDraft({ field: "tags", value: '["A"]' });
  expect(session.getSnapshot().draft?.changed).toBe(true);
  session.updateDraft({ field: "tags", value: "[]" });
  expect(session.getSnapshot().draft?.changed).toBe(false);
  session.cancelDraft();
  session.beginEdit(null, { tags: '["A","B"]', wake_word: '["A","B"]' });
  session.updateDraft({ field: "tags", value: '["B","A"]' });
  expect(session.getSnapshot().draft?.changed).toBe(false);
  session.updateDraft({ field: "wake_word", value: '["B","A"]' });
  expect(session.getSnapshot().draft?.changed).toBe(true);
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

it("requires the configured source channel for new drafts and quick annotation, but allows mixed selections", async () => {
  const f = await fixture(8);
  f.session.setSelection([1, 2]);
  f.session.setSelectionChannels([1, 2]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().error?.code).toBe("AnnotationChannelNotSelected");
  const preset = { id: "test", name: "test", templateId: f.session.getSnapshot().boot!.template.id, binding: "", values: {} };
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  f.session.setSelectionChannels([0, 1, 2]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft?.start).toBe(1);
  f.setFail(true);
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.session.getSnapshot().draft).toBeDefined();
  expect(f.session.getSnapshot().canUndo).toBe(false);
  f.setFail(false);
  expect((await f.session.submit()).ok).toBe(true);
  f.session.setSelectionChannels([7]);
  f.session.select(0);
  f.session.beginEdit(0);
  f.session.updateDraft({ field: "legacy", value: "保留" });
  expect((await f.session.submit()).ok).toBe(true);
  expect((await f.session.undo()).ok).toBe(true);
  expect((await f.session.redo()).ok).toBe(true);
  expect(f.saved().rows[0].legacy).toBe("保留");
  f.session.select(0);
  expect((await f.session.removeSelected()).ok).toBe(true);
  expect(f.saved().rows).toHaveLength(0);
});

it("supports all channels, custom channels, missing targets and mono compatibility", async () => {
  const f = await fixture(4);
  const config = f.session.getSnapshot().boot!.config;
  f.adapter.saveConfig = vi.fn(async () => {});
  await f.session.configure({ ...config, annotation: { timePrecision: "milliseconds", selectionChannel: 3 } });
  f.session.setSelection([1, 2]);
  f.session.setSelectionChannels([0, 1]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().error?.code).toBe("AnnotationChannelNotSelected");
  f.session.setSelectionChannels([2, 3]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  f.session.setSelectionChannels([]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().error?.code).toBe("AnnotationChannelNotSelected");
  f.session.setSelectionChannels([0, 1, 2, 3]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.session.cancelDraft();
  await f.session.configure({ ...config, annotation: { timePrecision: "milliseconds", selectionChannel: 5 } });
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().error?.code).toBe("AnnotationChannelUnavailable");
  const mono = await fixture();
  mono.adapter.saveConfig = vi.fn(async () => {});
  await mono.session.configure({ ...mono.session.getSnapshot().boot!.config, annotation: { timePrecision: "milliseconds", selectionChannel: 5 } });
  mono.session.setSelection([1, 2]);
  mono.session.beginEdit();
  expect(mono.session.getSnapshot().draft).toBeDefined();
});

it.each(["direct", "confirm"] as const)("uses the same channel gate for quick save mode %s", async mode => {
  const f = await fixture(32, mode);
  f.adapter.saveConfig = vi.fn(async () => {});
  const config = f.session.getSnapshot().boot!.config;
  await f.session.configure({ ...config, annotation: { ...config.annotation!, selectionChannel: 32 } });
  const preset = { id: "q", name: "快捷", templateId: f.session.getSnapshot().boot!.template.id, binding: "", values: {} };
  f.session.setSelection([1, 2]);
  f.session.setSelectionChannels([0, 30]);
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.setSelectionChannels([30, 31]);
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(true);
  if (mode === "confirm") {
    expect(f.adapter.saveLabels).not.toHaveBeenCalled();
    expect((await f.session.submit()).ok).toBe(true);
  }
  expect(f.saved().rows).toHaveLength(1);
});

it("creates a new audio session on same-file reload and rejects its old channel updates", async () => {
  const f = await fixture(4);
  const version = f.session.getSnapshot().audioVersion;
  f.session.setSelectionChannels([3]);
  await f.session.open(f.session.getSnapshot().active!);
  expect(f.session.getSnapshot().audioVersion).toBe(version + 1);
  f.session.setSelectionChannels([3], "a", version);
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeDefined();
});

it("resets channels on file changes and ignores stale views", async () => {
  const f = await fixture(4);
  f.session.setSelectionChannels([3]);
  await f.session.open({ id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" });
  f.session.setSelectionChannels([3], "a");
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeDefined();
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

it("requires a nonempty time selection before opening a new annotation draft", async () => {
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

it("applies save precision only after configuration succeeds and preserves committed history", async () => {
  const f = await fixture();
  f.session.setSelection([1 / 16000, 0.1004]);
  f.session.beginEdit();
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.saved().rows[0].start_sec).toBe("0.000");
  expect(f.saved().rows[0].end_sec).toBe("0.100");
  const config = f.session.getSnapshot().boot!.config;
  f.adapter.saveConfig = vi.fn(async () => {
    throw new Error("disk full");
  });
  expect(
    (
      await f.session.configure({
        ...config,
        annotation: { timePrecision: "samples" },
      })
    ).ok,
  ).toBe(false);
  expect(
    f.session.getSnapshot().boot!.config.annotation?.timePrecision ??
      "milliseconds",
  ).toBe("milliseconds");
  f.adapter.saveConfig = vi.fn(async () => {});
  expect(
    (
      await f.session.configure({
        ...config,
        annotation: { timePrecision: "samples" },
      })
    ).ok,
  ).toBe(true);
  f.session.setSelection([1 / 16000, 0.2]);
  f.session.beginEdit();
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.saved().rows[1].start_sec).toBe("0.00006");
  const before = structuredClone(f.saved().rows);
  await f.session.configure({
    ...config,
    annotation: { timePrecision: "milliseconds" },
  });
  await f.session.undo();
  expect(f.saved().rows).toHaveLength(1);
  await f.session.redo();
  expect(f.saved().rows).toEqual(before);
});

it("publishes saved work only on success and never counts undo/redo as additions", async () => {
  const f = await fixture(); const saved = vi.fn(); const unsubscribe = f.session.onSaved(saved);
  f.session.setSelection([1, 2]); f.session.beginEdit(); f.setFail(true);
  await f.session.submit(); expect(saved).not.toHaveBeenCalled();
  f.setFail(false); await f.session.submit();
  await f.session.undo(); await f.session.redo();
  f.session.beginEdit(0); f.session.updateDraft({ field: "note", value: "edited" }); await f.session.submit();
  f.session.select(0); await f.session.removeSelected();
  expect(saved.mock.calls.map(([e]) => e)).toEqual([{fileId:"a",added:1},{fileId:"a",added:0},{fileId:"a",added:0},{fileId:"a",added:0,edited:1},{fileId:"a",added:0,deleted:1}]);
  unsubscribe(); f.session.select(0); await f.session.duplicateSelected(); expect(saved).toHaveBeenCalledTimes(5);
});

it("template apply protects drafts, reports failures and uses the saved revision on writes", async()=>{
  const f=await fixture();const original=f.session.getSnapshot().boot!.template;
  const changed={...original,id:"different",revision:2};
  f.adapter.activateTemplate=vi.fn(async()=>({ template: changed, bound: true }));
  f.session.setSelection([1,2]);f.session.beginEdit();
  expect((await f.session.useTemplate("work",["a"],{id:changed.id,revision:2})).ok).toBe(false);
  expect(f.adapter.activateTemplate).not.toHaveBeenCalled();
  f.session.cancelDraft();
  vi.mocked(f.adapter.activateTemplate).mockRejectedValueOnce(new Error("disk full"));
  expect((await f.session.useTemplate("work",["a"],{id:changed.id,revision:2})).ok).toBe(false);
  expect(f.session.getSnapshot().boot!.template).toEqual(original);
  expect((await f.session.useTemplate("work",["a"],{id:changed.id,revision:2})).ok).toBe(true);
  f.session.beginEdit();await f.session.submit();
  expect(f.adapter.saveLabels).toHaveBeenLastCalledWith("a","0",expect.any(Array),{id:"different",revision:2},"新增标注", undefined);
});

it("removing another list row preserves the saved document and usable undo history", async () => {
  const f = await fixture();
  const config = f.session.getSnapshot().boot!.config;
  await f.session.configure({ ...config, workspace: { ...config.workspace, autoAdvance: false } });
  const current = f.session.getSnapshot().active!;
  f.adapter.importLocal = async () => [current, { id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" }];
  await f.session.import(["/b.wav"]);
  f.session.setSelection([1, 2]);
  f.session.beginEdit();
  expect((await f.session.submit()).ok).toBe(true);
  expect((await f.session.removeFromList("b")).ok).toBe(true);
  expect(f.session.getSnapshot().canUndo).toBe(true);
  expect(f.session.getSnapshot().opened?.document?.rows).toHaveLength(1);
  expect((await f.session.undo()).ok).toBe(true);
  expect(f.saved().rows).toEqual([]);
  expect(f.session.getSnapshot().files.map(file => file.id)).toEqual(["a"]);
});

it.each(["format", "readLocations", "saveDirectory"])("changes annotation storage (%s) only after persistence, replaces the document and clears history", async setting => {
  const f = await fixture();
  f.session.setSelection([1, 2]); f.session.beginEdit();
  const initial = f.session.getSnapshot().boot!.config;
  const patch = setting === "format" ? { format: "json" as const } : setting === "readLocations" ? { readLocations: [{ directory: "/inputs", depth: 2 }] } : { saveDirectory: "/output" };
  const next = { ...initial, annotation: { ...initial.annotation!, ...patch } };
  const save = vi.spyOn(f.adapter, "saveConfig");
  expect((await f.session.configure(next)).ok).toBe(false);
  expect(save).not.toHaveBeenCalled();
  f.session.cancelDraft();
  f.session.beginEdit();
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.session.getSnapshot().canUndo).toBe(true);
  save.mockRejectedValueOnce(new Error("destination unreadable"));
  const before = f.session.getSnapshot();
  expect((await f.session.configure(next)).ok).toBe(false);
  expect(f.session.getSnapshot().boot!.config).toBe(initial);
  expect(f.session.getSnapshot().opened).toBe(before.opened);
  const doc = { fields: ["start_sec", "end_sec"], rows: [], revision: "new-location" };
  save.mockResolvedValueOnce({ document: doc, files: [{ id: "a", name: "a.wav", path: "/a.wav", sourceId: "local", summary: { rows: 0, duration: 10, error: null } }] });
  expect((await f.session.configure(next)).ok).toBe(true);
  expect(f.session.getSnapshot().opened?.document).toBe(doc);
  expect(f.session.getSnapshot().opened?.audio).toBe(before.opened?.audio);
  expect(f.session.getSnapshot().history).toEqual([]);
  expect(f.session.getSnapshot().documentVersion).toBe(before.documentVersion + 1);
});

it("advances through the filtered list only after a successful save and stops at its end", async () => {
  const { adapter, setFail } = await fixture();
  const files = ["a", "b", "c", "d"].map(id => ({ id, name: id, path: id, sourceId: "test" }));
  const session = new AnnotationSession(adapter, id => id === "a" ? files[2] : undefined);
  await session.initialize();
  await session.activateFiles(files, "a");
  session.setSelection([1, 2]);
  session.beginEdit();
  setFail(true);
  expect((await session.submit()).ok).toBe(false);
  expect(session.getSnapshot().active?.id).toBe("a");
  setFail(false);
  expect((await session.submit()).ok).toBe(true);
  expect(session.getSnapshot().active?.id).toBe("c");
  session.setSelection([3, 4]);
  session.beginEdit();
  expect((await session.submit()).ok).toBe(true);
  expect(session.getSnapshot().active?.id).toBe("c");
});

it("defaults to advancing only after a successful new annotation save", async () => {
  const f = await fixture();
  expect(f.session.getSnapshot().boot!.config.workspace.autoAdvance).toBe(true);
  const current = f.session.getSnapshot().active!;
  f.adapter.importLocal = async () => [current, { id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" }];
  await f.session.import(["/b.wav"]);
  f.session.setSelection([1,2]); f.session.beginEdit(); f.setFail(true);
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.setFail(false);
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.session.getSnapshot().active?.id).toBe("b");
});

it("opens quick content in a selection-scoped draft without writing; refuses template drift and preserves existing drafts", async () => {
  const f = await fixture(1, "confirm");
  const template = f.session.getSnapshot().boot!.template;
  const preset = { id: "quick-1", name: "常用唤醒", templateId: template.id, binding: "Alt+Digit9", values: { wake_word: "你好机器人", notes: "测试备注" } };
  // Only actual fields can be supplied, including time-column protection.
  const values = { [template.fields[0].key]: template.fields[0].default };
  const valid = { ...preset, values };
  f.session.beginQuickAnnotation(valid);
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.setSelection([1.25, 2.75]);
  f.session.beginQuickAnnotation({ ...valid, values: { start_sec: "0" } });
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.beginQuickAnnotation({ ...valid, templateId: "other" });
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.beginQuickAnnotation(valid);
  expect(f.session.getSnapshot().draft).toMatchObject({ index: null, start: 1.25, end: 2.75, row: values });
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  const draft = f.session.getSnapshot().draft;
  f.session.beginQuickAnnotation({ ...valid, values: {} });
  expect(f.session.getSnapshot().draft).toBe(draft);
  f.setFail(true);
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.session.getSnapshot().draft).toBeDefined();
  f.setFail(false);
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.saved().rows).toHaveLength(1);
});

it("saves quick annotations directly by default, including legacy configs, without showing a draft", async () => {
  for (const mode of [undefined, "direct"] as const) {
    const f = await fixture(1, mode);
    const template = f.session.getSnapshot().boot!.template;
    const preset = { id: "q", name: "快捷", templateId: template.id, binding: "", values: {} };
    const observed: boolean[] = [];
    const unsubscribe = f.session.subscribe(() => observed.push(!!f.session.getSnapshot().draft));
    f.session.setSelection([1.25, 2.75]);
    expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(true);
    expect(f.saved().rows).toHaveLength(1);
    expect(f.saved().rows[0]).toMatchObject({ start_sec: "1.250", end_sec: "2.750" });
    expect(f.session.getSnapshot().canUndo).toBe(true);
    expect(observed).not.toContain(true);
    await f.session.undo();
    expect(f.saved().rows).toHaveLength(0);
    unsubscribe();
  }
});

it("retains the quick draft on failed direct save and retries through the normal save interface", async () => {
  const f = await fixture();
  const template = f.session.getSnapshot().boot!.template;
  const preset = { id: "q", name: "快捷", templateId: template.id, binding: "", values: { wake_word: "重试内容" } };
  f.session.setSelection([1, 2]);
  f.setFail(true);
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(f.session.getSnapshot()).toMatchObject({ phase: "idle", canUndo: false, draft: { start: 1, end: 2, row: preset.values } });
  expect(f.saved().rows).toHaveLength(0);
  f.setFail(false);
  expect((await f.session.submit()).ok).toBe(true);
  expect(f.saved().rows[0].wake_word).toBe("重试内容");
  expect(f.session.getSnapshot().draft).toBeUndefined();
});

it("shows incomplete quick drafts for correction and refuses empty ranges and excluded annotation channels", async () => {
  const f = await fixture();
  const template = f.session.getSnapshot().boot!.template;
  const preset = { id: "q", name: "快捷", templateId: template.id, binding: "", values: {} };
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  f.session.dismissError();
  f.session.setSelection([1, 2]);
  expect((await f.session.beginQuickAnnotation({ ...preset, values: { wake_word: "" } })).ok).toBe(false);
  expect(f.session.getSnapshot().draft?.row.wake_word).toBe("");
  expect(f.adapter.saveLabels).not.toHaveBeenCalled();
  const multi = await fixture(2);
  multi.session.setSelection([1, 2]);
  multi.session.setSelectionChannels([1]);
  expect((await multi.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(multi.session.getSnapshot().draft).toBeUndefined();
  expect(multi.adapter.saveLabels).not.toHaveBeenCalled();
});

it("blocks repeated quick saves while persisting and advances only after durable success", async () => {
  const f = await fixture();
  const current = f.session.getSnapshot().active!;
  f.adapter.importLocal = async () => [current, { id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" }];
  await f.session.import(["/b.wav"]);
  const template = f.session.getSnapshot().boot!.template;
  const preset = { id: "q", name: "快捷", templateId: template.id, binding: "", values: {} };
  const save = f.adapter.saveLabels;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  f.adapter.saveLabels = vi.fn(async (...args: Parameters<DesktopClient["saveLabels"]>) => { await pending; return save(...args); });
  f.session.setSelection([1, 2]);
  const first = f.session.beginQuickAnnotation(preset);
  expect(f.session.getSnapshot().phase).toBe("saving");
  expect(f.session.getSnapshot().active?.id).toBe("a");
  expect((await f.session.beginQuickAnnotation(preset)).ok).toBe(false);
  expect(f.adapter.saveLabels).toHaveBeenCalledTimes(1);
  release();
  expect((await first).ok).toBe(true);
  expect(f.saved().rows).toHaveLength(1);
  expect(f.session.getSnapshot().active?.id).toBe("b");
  expect(f.session.getSnapshot().draft).toBeUndefined();
});

it("does not offer to resave an already committed quick draft when opening the next file fails", async () => {
  const f = await fixture();
  const current = f.session.getSnapshot().active!;
  f.adapter.importLocal = async () => [current, { id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" }];
  await f.session.import(["/b.wav"]);
  const open = f.adapter.openAudio;
  f.adapter.openAudio = async (...args) => {
    if (args[0] === "b") throw new Error("next file failed");
    return open(...args);
  };
  const template = f.session.getSnapshot().boot!.template;
  f.session.setSelection([1, 2]);
  expect((await f.session.beginQuickAnnotation({ id: "q", name: "快捷", templateId: template.id, binding: "", values: {} })).ok).toBe(false);
  expect(f.saved().rows).toHaveLength(1);
  expect(f.adapter.saveLabels).toHaveBeenCalledTimes(1);
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().canUndo).toBe(true);
});

it("rejects quick shortcut collisions before persistence and retains the saved presets on write failure", async () => {
  const f = await fixture();
  const config = f.session.getSnapshot().boot!.config;
  const preset = { id: "quick-1", name: "测试", templateId: "wake-word", binding: "KeyB", values: {} };
  const before = f.session.getSnapshot().boot!.config;
  expect((await f.session.configure({ ...config, quickAnnotations: [preset] })).ok).toBe(false);
  expect(f.session.getSnapshot().boot!.config).toBe(before);
  f.adapter.saveConfig = vi.fn(async () => { throw new Error("write failed"); });
  expect((await f.session.configure({ ...config, quickAnnotations: [{ ...preset, binding: "Alt+Digit9" }] })).ok).toBe(false);
  expect(f.adapter.saveConfig).toHaveBeenCalledTimes(1);
  expect(f.session.getSnapshot().boot!.config).toBe(before);
});

it("loads durable activity independently of undo and advances it only after a successful save", async () => {
  const f = await fixture();
  const boot = await f.adapter.bootstrap();
  const activity = [{ id: 1, fileId: "a", fileName: "a.wav", path: "/fixture/a.wav", action: "新增标注", time: "2026-01-01T00:00:00Z", rows: 1 }];
  f.adapter.bootstrap = async () => ({ ...boot, activity });
  await f.session.initialize();
  expect(f.session.getSnapshot().activity).toEqual(activity);
  expect(f.session.getSnapshot().canUndo).toBe(false);
  f.session.setSelection([1, 2]); f.session.beginEdit(); f.setFail(true);
  await f.session.submit();
  expect(f.session.getSnapshot().activity).toEqual(activity);
  f.setFail(false);
  const save = f.adapter.saveLabels;
  f.adapter.saveLabels = async (...args) => ({ ...await save(...args), activity: [{ ...activity[0], id: 2, rows: 2 }, ...activity] });
  await f.session.submit();
  expect(f.session.getSnapshot().activity).toHaveLength(2);
  expect(f.session.getSnapshot().canUndo).toBe(true);
});

it("explicit repair owns busy state, rejects drafts and stale templates, and clears obsolete undo only on success", async () => {
  const f = await fixture();
  await f.session.activateFiles([{ id: "a", name: "a.wav", path: "/a.wav", sourceId: "test" }], "a");
  f.session.setSelection([1, 2]); f.session.beginEdit(); await f.session.submit();
  const template = f.session.getSnapshot().boot!.template;
  const reference = { id: template.id, revision: template.revision ?? 1 };
  const plan = { path: "/fixture/a.txt", format: "txt" as const, revision: "1", rows: 1, currentFields: ["legacy"], targetFields: ["note"], removedFields: ["legacy"], addedFields: ["note"] };
  f.adapter.repairAnnotationFormat = vi.fn(async () => { throw new Error("conflict"); });
  await expect(f.session.repairFormat("a", reference, plan)).rejects.toThrow("conflict");
  expect(f.session.getSnapshot().canUndo).toBe(true);
  f.session.beginEdit(0);
  await expect(f.session.repairFormat("a", reference, plan)).rejects.toThrow("请先保存");
  f.session.cancelDraft();
  await expect(f.session.repairFormat("a", { ...reference, revision: 999 }, plan)).rejects.toThrow("模板已切换");
  let finish!: (value: { document: LabelDocument; warnings: string[]; backup: string }) => void;
  f.adapter.repairAnnotationFormat = vi.fn(() => new Promise<{ document: LabelDocument; warnings: string[]; backup: string }>(resolve => { finish = resolve; }));
  const pending = f.session.repairFormat("a", reference, plan);
  expect(f.session.getSnapshot().phase).toBe("saving");
  expect((await f.session.open({ id: "b", name: "b.wav", path: "/b.wav", sourceId: "test" })).ok).toBe(false);
  finish({ document: { fields: plan.targetFields, rows: [{ note: "" }], revision: "converted" }, warnings: [], backup: "/fixture/a.txt.backup" });
  expect(await pending).toEqual({ backup: "/fixture/a.txt.backup" });
  expect(f.session.getSnapshot().canUndo).toBe(false);
  expect(f.session.getSnapshot().opened?.document?.revision).toBe("converted");
  expect(f.session.getSnapshot().phase).toBe("idle");
});

it('publishes migration state only after durable apply and keeps the old history after rollback',async()=>{
 const f=await fixture();f.session.setSelection([1,2]);f.session.beginEdit();await f.session.submit();
 const before=f.session.getSnapshot();
 f.adapter.applyTemplateMigration=vi.fn().mockRejectedValueOnce({code:'MigrationRolledBack',message:'restored'});
 await expect(f.session.applyTemplateMigration('plan')).rejects.toMatchObject({code:'MigrationRolledBack'});
 expect(f.session.getSnapshot().boot).toBe(before.boot);expect(f.session.getSnapshot().opened).toBe(before.opened);expect(f.session.getSnapshot().canUndo).toBe(true);
 const config={...before.boot!.config,quickAnnotations:[]};const template={...before.boot!.template,revision:20};
 const result={template,config,document:{fields:['start_sec','end_sec','word','unknown'],rows:[],revision:'migrated'},documentError:null};
 let release!:(value:typeof result)=>void;
 f.adapter.applyTemplateMigration=vi.fn().mockReturnValue(new Promise(resolve=>{release=resolve;}));
 const applying=f.session.applyTemplateMigration('new');expect(f.session.getSnapshot().phase).toBe('saving');expect(f.session.getSnapshot().boot).toBe(before.boot);
 release(result);await applying;
 expect(f.session.getSnapshot().opened?.document).toBe(result.document);expect(f.session.getSnapshot().boot?.template.revision).toBe(20);expect(f.session.getSnapshot().canUndo).toBe(false);expect(f.session.getSnapshot().documentVersion).toBe(before.documentVersion+1);
});
it('blocks annotation and configuration changes while recovery is required and enables them after recovery',async()=>{
 const f=await fixture();const before=f.session.getSnapshot();
 f.adapter.applyTemplateMigration=vi.fn().mockRejectedValue({code:'MigrationRecoveryRequired',message:'recovery required'});
 await expect(f.session.applyTemplateMigration('plan')).rejects.toMatchObject({code:'MigrationRecoveryRequired'});
 expect(f.session.getSnapshot().boot?.migrationRecovery).toBe('recovery required');
 expect((await f.session.configure(before.boot!.config)).ok).toBe(false);
 f.session.setSelection([1,2]);f.session.beginEdit();expect(f.session.getSnapshot().draft).toBeUndefined();
 f.adapter.recoverTemplateMigration=vi.fn().mockResolvedValue({template:before.boot!.template,config:before.boot!.config,document:before.opened!.document,documentError:null});
 await f.session.recoverTemplateMigration();expect(f.session.getSnapshot().boot?.migrationRecovery).toBeNull();f.session.beginEdit();expect(f.session.getSnapshot().draft).toBeDefined();
});

it('refreshes externally changed template data while preserving valid undo history on a no-op refresh',async()=>{
 const f=await fixture();f.session.setSelection([1,2]);f.session.beginEdit();await f.session.submit();const before=f.session.getSnapshot();
 f.adapter.refreshTemplateWorkspace=vi.fn().mockResolvedValue({template:before.boot!.template,config:before.boot!.config,document:before.opened!.document,documentError:null});await f.session.refreshTemplateWorkspace('workspace');expect(f.session.getSnapshot().canUndo).toBe(true);
 const result={template:{...before.boot!.template,revision:50},config:before.boot!.config,document:{...before.opened!.document!,revision:'externally-migrated'},documentError:null};f.adapter.refreshTemplateWorkspace=vi.fn().mockResolvedValue(result);await f.session.refreshTemplateWorkspace('workspace');expect(f.session.getSnapshot().boot!.template.revision).toBe(50);expect(f.session.getSnapshot().opened!.document!.revision).toBe('externally-migrated');expect(f.session.getSnapshot().canUndo).toBe(false);
});

it("uses migrated preset identities when reopening an older workspace revision", async () => {
  const f = await fixture(1, "confirm");
  const template = f.session.getSnapshot().boot!.template;
  const field = template.fields[0];
  f.session.setSelection([1, 2]);
  const outcome = await f.session.beginQuickAnnotation({ id: "identity", name: "跨修订", templateId: template.id, binding: "", values: { renamed: field.default }, fieldIdentities: { renamed: field.identity ?? field.key } });
  expect(outcome.ok).toBe(true);
  expect(f.session.getSnapshot().draft?.row[field.key]).toBe(field.default);
  expect(f.session.getSnapshot().draft?.row).not.toHaveProperty("renamed");
});

it('keeps valid undo history after rollback recovery and clears it after recovering a committed migration',async()=>{
 const f=await fixture();f.session.setSelection([1,2]);f.session.beginEdit();await f.session.submit();const before=f.session.getSnapshot();
 f.adapter.applyTemplateMigration=vi.fn().mockRejectedValue({code:'MigrationRecoveryRequired',message:'retry rollback'});
 await expect(f.session.applyTemplateMigration('plan')).rejects.toMatchObject({code:'MigrationRecoveryRequired'});
 f.adapter.recoverTemplateMigration=vi.fn().mockResolvedValue({template:before.boot!.template,config:before.boot!.config,document:before.opened!.document,documentError:null});
 await f.session.recoverTemplateMigration();expect(f.session.getSnapshot().canUndo).toBe(true);
 expect(f.session.getSnapshot().selected).toEqual(before.selected);
 f.adapter.recoverTemplateMigration=vi.fn().mockResolvedValue({template:{...before.boot!.template,revision:99},config:before.boot!.config,document:{...before.opened!.document!,revision:'committed-migration'},documentError:null});
 await f.session.recoverTemplateMigration();expect(f.session.getSnapshot().canUndo).toBe(false);
});
it("merges only the committed conversion history delta without losing earlier activity", async () => {
  const f = await fixture();
  await f.session.activateFiles([{id:"a",name:"a.wav",path:"/a.wav",sourceId:"test"}], "a");
  const template = f.session.getSnapshot().boot!.template;
  const reference = {id:template.id,revision:template.revision ?? 1};
  const plan = {path:"/a.txt",format:"txt" as const,revision:"0",rows:0,currentFields:[],targetFields:[],removedFields:[],addedFields:[]};
  const entry = {id:90001,fileId:"a",fileName:"a.wav",path:"/a.wav",action:"转换",time:"2026-11-09T00:00:00Z",rows:0};
  f.adapter.repairAnnotationFormat = vi.fn(async()=>({document:{fields:[],rows:[],revision:"converted"},warnings:[],backup:"/a.backup",activityDelta:entry}));
  const previous = f.session.getSnapshot().activity;
  await f.session.repairFormat("a",reference,plan);
  expect(f.session.getSnapshot().activity).toEqual([entry,...previous].slice(0,1000));
  await f.session.repairFormat("a",reference,plan);
  expect(f.session.getSnapshot().activity.filter(item => item.id===entry.id)).toHaveLength(1);
});

it.each([1, 4])("edits time on a %i-channel canvas, preserving fields, cancellation, failures and undo", async channels => {
  const f = await fixture(channels);
  f.session.setSelection([1, 2]); f.session.beginEdit();
  f.session.updateDraft({ field: "legacy", value: "preserve" });
  expect((await f.session.submit()).ok).toBe(true);
  const original = structuredClone(f.saved().rows[0]);
  f.session.select(0);
  if (channels > 1) f.session.setSelectionChannels([1]);
  f.session.editTiming(0, [.5, 2.5]);
  f.session.editTiming(0, [.4, 2.6]);
  expect(f.session.getSnapshot()).toMatchObject({draft:{mode:"timing",start:.4,end:2.6},selection:[.4,2.6],selected:0});
  expect(f.saved().rows[0]).toEqual(original);
  f.session.cancelDraft();
  expect(f.session.getSnapshot()).toMatchObject({selection:[1,2],selected:0,draft:undefined});
  f.session.editTiming(0, [.5, 2.5]); f.session.editTiming(0, [1,2]);
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.editTiming(0, [.5, 2.5]); f.setFail(true);
  expect((await f.session.submit()).ok).toBe(false);
  expect(f.session.getSnapshot()).toMatchObject({draft:{mode:"timing",start:.5,end:2.5},selection:[.5,2.5]});
  expect(f.saved().rows[0]).toEqual(original);
  f.setFail(false); expect((await f.session.submit()).ok).toBe(true);
  expect(f.session.getSnapshot()).toMatchObject({selected:0,selection:[.5,2.5],draft:undefined});
  expect(f.saved().rows[0]).toMatchObject({legacy:"preserve",start_sec:"0.500",end_sec:"2.500"});
  expect((await f.session.undo()).ok).toBe(true); expect(f.saved().rows[0]).toEqual(original);
  expect((await f.session.redo()).ok).toBe(true); expect(f.saved().rows[0].start_sec).toBe("0.500");
});
it("rejects invalid canvas ranges and protects active drafts and file boundaries", async () => {
  const f = await fixture(); f.session.setSelection([1,2]); f.session.beginEdit(); await f.session.submit(); f.session.select(0);
  for (const range of [[-1,2],[2,1],[1,1],[1,11],[NaN,2]] as [number,number][]) f.session.editTiming(0, range);
  expect(f.session.getSnapshot().draft).toBeUndefined();
  f.session.editTiming(0,[.5,2]);
  expect((await f.session.open({id:"other",name:"other.wav",path:"/other.wav",sourceId:"test"})).ok).toBe(false);
  expect(f.session.getSnapshot().active?.id).toBe("a");
  f.session.cancelDraft(); f.session.beginEdit(0);
  f.session.editTiming(0,[.7,2]); expect(f.session.getSnapshot().draft?.mode).toBeUndefined();
  expect(f.session.getSnapshot().draft?.start).toBe(1);
  const multi = await fixture(2); multi.session.editTiming(0,[0,1]); expect(multi.session.getSnapshot().draft).toBeUndefined();
});

it("allows browsing an unbound workspace but requires an explicit template for annotation", async () => {
  const f = await fixture();
  const template = f.session.getSnapshot().boot!.template;
  f.adapter.activateTemplate = vi.fn(async (_workspace, _files, reference) => ({ template, bound: !!reference }));
  expect((await f.session.useTemplate("unbound", ["a"])).ok).toBe(true);
  f.session.setSelection([1, 2]); f.session.beginEdit();
  expect(f.session.getSnapshot().draft).toBeUndefined();
  expect(f.session.getSnapshot().error?.message).toContain("选择标注模板");
  expect(f.session.getSnapshot().opened?.audio.duration).toBe(10);
  expect((await f.session.useTemplate("unbound", ["a"], { id: template.id, revision: template.revision ?? 1 })).ok).toBe(true);
  f.session.beginEdit(); expect(f.session.getSnapshot().draft).toBeDefined();
});
