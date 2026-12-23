import { afterEach, expect, it, vi } from "vitest";
import {
  StatisticsSession,
  matchesStatistics,
  matchAfterSave,
  resolveStatisticsMatch,
  type StatisticsMatch,
  type JobSnapshot,
  type StatisticsAdapter,
  type StatisticsChannel,
  type StatisticsReport,
} from "./statistics-session";
import { previewStatistics } from "./statistics-adapter";
const report: StatisticsReport = {
  fields: ["speaker"],
  availableFields: ["speaker"],
  fieldValues: {},
  groups: [],
  rows: 4,
  files: 2,
  scanned: 2,
  total: 2,
  issues: [],
  issueCount: 0,
};
const query = { fields: ["speaker"], conditions: [] };
const context = {
  key: "one",
  files: [{ id: "a", name: "a.wav", path: "/a.wav", sourceId: "test" }],
};
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
function connect(adapter: StatisticsChannel | StatisticsAdapter) {
  return new StatisticsSession(
    "open" in adapter ? adapter : { open: async () => adapter },
  );
}
function lifecycle() {
  return {
    setActive: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}
afterEach(() => vi.useRealTimers());
it("keeps hidden tasks alive without retaining payloads and ignores superseded status responses", async () => {
  const delayed = deferred<JobSnapshot>();
  const adapter: StatisticsChannel = {
    ...lifecycle(),
    start: vi.fn().mockResolvedValue(undefined),
    status: vi
      .fn()
      .mockImplementationOnce(() => delayed.promise)
      .mockImplementation(async (generation: number) => ({
        generation,
        phase: "ready",
        scanned: 2,
        total: 2,
        report,
        error: null,
      })),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const a = connect(adapter),
    b = connect(adapter);
  a.request(context, query);
  await vi.waitFor(() => expect(adapter.status).toHaveBeenCalledTimes(1));
  const oldGeneration = vi.mocked(adapter.status).mock.calls[0][0];
  a.setActive(false);
  b.request(context, query);
  await vi.waitFor(() => expect(b.getSnapshot().phase).toBe("ready"));
  delayed.resolve({
    generation: oldGeneration,
    phase: "ready",
    scanned: 2,
    total: 2,
    report,
    error: null,
  });
  await Promise.resolve();
  expect(a.getSnapshot().report).toBeUndefined();
  expect(a.getSnapshot().phase).toBe("ready");
  expect(adapter.cancel).not.toHaveBeenCalled();
  expect(b.getSnapshot().report).toEqual(report);
  b.setActive(false);
  expect(b.getSnapshot().report).toBeUndefined();
  a.setActive(true);
  await vi.waitFor(() => expect(a.getSnapshot().report).toEqual(report));
  expect(adapter.start).toHaveBeenCalledTimes(2);
  a.dispose();
  b.dispose();
});
it("ignores stale workspace responses, cancels old work and clears cross-workspace results", async () => {
  const old = deferred<void>();
  const adapter: StatisticsChannel = {
    ...lifecycle(),
    start: vi
      .fn()
      .mockImplementationOnce(() => old.promise)
      .mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue(undefined),
    status: vi.fn(async (generation: number): Promise<JobSnapshot> => ({
      generation,
      phase: "ready",
      scanned: 2,
      total: 2,
      report,
      error: null,
    })),
  };
  const session = connect(adapter);
  session.request(context, query);
  await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(1));
  session.request({ ...context, key: "two" }, query);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  expect(adapter.cancel).toHaveBeenCalled();
  old.resolve();
  await Promise.resolve();
  expect(adapter.status).toHaveBeenCalledTimes(1);
  session.request({ ...context, key: "three" }, query);
  expect(session.getSnapshot().report).toBeUndefined();
  session.dispose();
});
it("keeps the previous committed report on refresh failure and recovers on retry", async () => {
  const adapter: StatisticsChannel = {
    ...lifecycle(),
    start: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue(undefined),
    status: vi.fn(async (generation: number): Promise<JobSnapshot> => ({
      generation,
      phase: "ready",
      scanned: 2,
      total: 2,
      report,
      error: null,
    })),
  };
  const session = connect(adapter);
  session.request(context, query);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  vi.mocked(adapter.start).mockRejectedValueOnce({ message: "disk failed" });
  session.refresh();
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("error"));
  expect(session.getSnapshot()).toMatchObject({
    report,
    stale: true,
    error: "disk failed",
  });
  session.refresh();
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  expect(session.getSnapshot().stale).toBe(false);
  session.dispose();
});
it("stops polling and prevents publication after disposal", async () => {
  vi.useFakeTimers();
  const adapter: StatisticsChannel = {
    ...lifecycle(),
    start: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn().mockResolvedValue(undefined),
    status: vi.fn(async (generation: number): Promise<JobSnapshot> => ({
      generation,
      phase: "running",
      scanned: 1,
      total: 2,
      report: null,
      error: null,
    })),
  };
  const session = connect(adapter);
  session.request(context, query);
  await vi.advanceTimersByTimeAsync(200);
  const count = vi.mocked(adapter.status).mock.calls.length;
  session.dispose();
  await vi.advanceTimersByTimeAsync(1000);
  expect(adapter.status).toHaveBeenCalledTimes(count);
});
it("requires all conditions in the same row and distinguishes missing, empty and no", () => {
  expect(
    matchesStatistics({ flag: "" }, [{ field: "flag", value: null }]),
  ).toBe(false);
  expect(
    matchesStatistics({ flag: "no" }, [{ field: "flag", value: "" }]),
  ).toBe(false);
  expect(matchesStatistics({}, [{ field: "flag", value: null }])).toBe(true);
  expect(
    matchesStatistics({ speaker: "A", flag: "yes" }, [
      { field: "speaker", value: "A" },
      { field: "flag", value: "no" },
    ]),
  ).toBe(false);
});
it("browser adapter counts only committed documents and preserves custom field combinations", async () => {
  const adapter = previewStatistics(
    new Map([
      [
        "a",
        {
          fields: ["custom"],
          rows: [{ custom: "" }, { custom: "no" }, { custom: "no" }],
          revision: "1",
        },
      ],
      ["b", { fields: [], rows: [{}], revision: "1" }],
    ]),
    ["custom"],
  );
  const channel = await adapter.open();
  await channel.start(
    1,
    ["a", "b"],
    { fields: ["custom"], conditions: [] },
    false,
  );
  const r = (await channel.status(1)).report!;
  expect(r.rows).toBe(4);
  expect(r.files).toBe(2);
  expect(r.groups).toHaveLength(3);
  expect(r.groups[0]).toEqual({ values: ["no"], rows: 2, fileIds: ["a"] });
});

it("applies saved file budgets and retries after settings change", async () => {
  const adapter = previewStatistics(new Map(), []);
  const session = connect(adapter);
  const files = Array.from({ length: 10_001 }, (_, i) => ({
    ...context.files[0],
    id: String(i),
  }));
  session.request({ ...context, files }, query);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  session.request({ ...context, files, maxFiles: 10_000 }, query);
  await vi.waitFor(() =>
    expect(session.getSnapshot().error).toContain(
      "10001 个文件，超过设置上限 10000",
    ),
  );
  session.request({ ...context, files, maxFiles: 50_000 }, query);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  expect(session.getSnapshot().error).toBeUndefined();
  session.dispose();
});
it("suggests nonempty saved values even when conditions match no rows", async () => {
  const adapter = previewStatistics(
    new Map([
      [
        "a",
        {
          fields: ["word"],
          rows: [{ word: "hello" }, { word: "" }],
          revision: "1",
        },
      ],
    ]),
    ["word"],
  );
  const channel = await adapter.open();
  await channel.start(
    1,
    ["a"],
    { fields: ["word"], conditions: [{ field: "word", value: "other" }] },
    false,
  );
  const result = (await channel.status(1)).report!;
  expect(result.groups).toEqual([]);
  expect(result.fieldValues.word).toEqual(["hello"]);
});

it("uses four grouping fields by default and reapplies a changed group limit without trimming the query", async () => {
  const adapter = previewStatistics(
    new Map([
      [
        "a",
        {
          fields: ["a", "b", "c", "d", "e"],
          rows: [{ a: "A", b: "B", c: "C", d: "D", e: "E" }],
          revision: "1",
        },
      ],
    ]),
    [],
  );
  const session = connect(adapter);
  const grouped = { fields: ["a", "b", "c", "d"], conditions: [] };
  session.request(context, grouped);
  await vi.waitFor(() =>
    expect(session.getSnapshot().report?.groups[0].values).toEqual([
      "A",
      "B",
      "C",
      "D",
    ]),
  );
  const more = { ...grouped, fields: [...grouped.fields, "e"] };
  session.request(context, more);
  await vi.waitFor(() =>
    expect(session.getSnapshot().error).toContain("允许 1–4 个"),
  );
  session.request({ ...context, maxGroupFields: 5 }, more);
  await vi.waitFor(() =>
    expect(session.getSnapshot().report?.groups[0].values).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
    ]),
  );
  session.request({ ...context, maxGroupFields: 2 }, more);
  await vi.waitFor(() =>
    expect(session.getSnapshot().error).toContain("允许 1–2 个"),
  );
  expect(more.fields).toHaveLength(5);
  session.dispose();
});
it("closes a late owner after disposal and opens a fresh owner on remount", async () => {
  const pending = deferred<StatisticsChannel>();
  const backend = previewStatistics(new Map(), ["speaker"]);
  const old = await backend.open(),
    fresh = await backend.open();
  const late = { ...old, close: vi.fn(old.close), start: vi.fn(old.start) };
  const next = { ...fresh, start: vi.fn(fresh.start) };
  const adapter = {
    open: vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(next),
  };
  const session = new StatisticsSession(adapter);
  session.request(context, query);
  session.dispose();
  session.request({ ...context, key: "new" }, query);
  pending.resolve(late);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  expect(late.close).toHaveBeenCalledOnce();
  expect(late.start).not.toHaveBeenCalled();
  expect(next.start).toHaveBeenCalledOnce();
  expect(adapter.open).toHaveBeenCalledTimes(2);
  session.dispose();
});
it("newer workspace wins even when the old owner has not opened yet", async () => {
  const pending = deferred<StatisticsChannel>();
  const channel = await previewStatistics(new Map(), ["speaker"]).open();
  const start = vi.fn(channel.start);
  const session = new StatisticsSession({ open: () => pending.promise });
  session.request(context, query);
  session.request({ ...context, key: "latest", files: [] }, query);
  pending.resolve({ ...channel, start });
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][1]).toEqual([]);
  session.dispose();
});
it("closing one real adapter channel never cancels another and cannot resurrect the closed channel", async () => {
  const adapter = previewStatistics(new Map(), ["speaker"]);
  const a = await adapter.open(),
    b = await adapter.open();
  await Promise.all([
    a.start(1, [], query, false),
    b.start(1, [], query, false),
  ]);
  await a.close();
  expect((await b.status(1)).phase).toBe("ready");
  expect((await a.status(1)).phase).toBe("cancelled");
  await expect(a.start(2, [], query, false)).rejects.toThrow();
  await b.close();
});
it("shows evicted results explicitly and refreshes without an automatic rescan loop", async () => {
  const adapter = previewStatistics(new Map(), ["speaker"]);
  const session = new StatisticsSession(adapter);
  session.request(context, query);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  session.setActive(false);
  const channels: StatisticsChannel[] = [];
  for (let i = 0; i < 16; i++) {
    const channel = await adapter.open();
    channels.push(channel);
    await channel.start(1, [], query, false);
  }
  session.setActive(true);
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("evicted"));
  expect(session.getSnapshot().report).toBeUndefined();
  expect(session.getSnapshot().error).toContain("重新加载");
  session.refresh();
  await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("ready"));
  session.dispose();
  await Promise.all(channels.map((c) => c.close()));
});

it("orders available template fields by layout while preserving historical columns and chosen grouping axes", async () => {
  const { parseTemplate, defaultWidget } = await import("../templates/template-model");
  const raw = (await import("../../../config/templates/wake-word.json")).default;
  const template = parseTemplate(raw);
  const keys = template.fields.map(field => field.key);
  template.ui!.groups = [{ id: "reversed", label: "Reordered", items: [...keys].reverse().map(field => ({ field, widget: defaultWidget(template.fields.find(f => f.key === field)!) })) }];
  const channel = await previewStatistics(new Map([["a", {
    fields: ["start_sec", ...keys, "legacy_column"],
    rows: [{ [keys[0]]: "first", [keys[1]]: "second", legacy_column: "kept" }],
    revision: "fixture",
  }]]), keys, () => template).open();
  try {
    await channel.start(1, ["a"], { fields: [keys[0], keys[1]], conditions: [] }, false);
    const report = (await channel.status(1)).report!;
    expect(report.availableFields).toEqual([...keys].reverse().concat("legacy_column"));
    expect(report.fields).toEqual([keys[0], keys[1]]);
    expect(report.groups[0].values).toEqual(["first", "second"]);
  } finally { await channel.close(); }
});

it("filters saved documents by date before field grouping without inventing dates for old records", async () => {
  const doc = { fields: ["speaker"], rows: [{ speaker: "a" }], revision: "r" };
  const documents = new Map(["old", "new", "missing", "end"].map(id => [id, doc]));
  const times: Record<string, number> = { old: 999, new: 1000, end: 2000 };
  const channel = await previewStatistics(documents, ["speaker"], undefined, id => times[id]).open();
  await channel.start(1, [...documents.keys()], { ...query, dateRange: { startMs: 1000, endMs: 2000 } }, false);
  expect((await channel.status(1)).report).toMatchObject({ files: 1, rows: 1, groups: [{ fileIds: ["new"] }] });
  await channel.start(2, [...documents.keys()], query, false);
  expect((await channel.status(2)).report?.files).toBe(4);
  await channel.close();
});

it("keeps a file while any saved row satisfies the whole group within the original file and date scope", () => {
  const match: StatisticsMatch = {
    workspaceId: "one", pageId: "chart", queryKey: "speaker", scopedFileId: "a",
    dateRange: { startMs: 10, endMs: 20 }, values: ["Alice"], fileIds: ["a"],
    conditions: [{ field: "speaker", value: "Alice" }, { field: "room", value: "quiet" }],
  };
  const hit = { speaker: "Alice", room: "quiet" };
  const others = [{ ...hit, room: "noisy" }, { ...hit, speaker: "Bob" }];
  expect(matchAfterSave(match, "a", [hit, hit], 10).fileIds).toEqual(["a"]);
  expect(matchAfterSave(match, "a", [...others, hit], 10).fileIds).toEqual(["a"]);
  const empty = matchAfterSave(match, "a", others, 10);
  expect(empty.fileIds).toEqual([]);
  expect(matchAfterSave(empty, "b", [hit], 10).fileIds).toEqual([]);
  expect(matchAfterSave(empty, "a", [hit], 19).fileIds).toEqual(["a"]);
  expect(matchAfterSave(match, "a", [hit], 20).fileIds).toEqual([]);
  expect(matchAfterSave(match, "a", [], undefined)).toBe(match);
});

it("follows the exact raw grouping values when groups disappear or change order", () => {
  const match: StatisticsMatch = {
    workspaceId: "one", pageId: "chart", queryKey: "speaker", values: [null, ""],
    fileIds: ["a"], conditions: [{ field: "speaker", value: null }, { field: "room", value: "" }],
  };
  const other = { values: ["", null], rows: 1, fileIds: ["b"] };
  const { match: empty, group } = resolveStatisticsMatch(match, { ...report, groups: [other] });
  expect(group).toBeUndefined();
  expect(empty.fileIds).toEqual([]);
  const hit = { values: [null, ""], rows: 1, fileIds: ["c"] };
  expect(resolveStatisticsMatch(empty, { ...report, groups: [other, hit] }).match.fileIds).toEqual(["c"]);
});
