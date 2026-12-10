import { expect, it, vi } from "vitest";
import {
  PomodoroSession,
  byWorkspace,
  totals,
  elapsed,
  type FocusRecord,
  type FocusStorage,
} from "./pomodoro-session";
async function fixture(storage?: FocusStorage) {
  let now = 1000000;
  const data = new Map<string, FocusRecord>();
  const adapter = storage ?? {
    load: async () => [...data.values()],
    save: vi.fn(async (r: FocusRecord) => {
      data.set(r.id, structuredClone(r));
    }),
  };
  const notice = vi.fn();
  const session = new PomodoroSession(adapter, notice, () => now);
  await session.initialize();
  return {
    session,
    notice,
    adapter,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}
it("counts successful scoped saves, separates workspaces and excludes pauses, deduplicates files within a time range", async () => {
  const f = await fixture();
  const s = f.session;
  s.start({ id: "a", name: "A" });
  s.start({ id: "b", name: "B" });
  s.recordSave({ id: "a", name: "A" }, "file1", 1);
  f.advance(1000);
  s.recordSave({ id: "a", name: "A" }, "file1", 2);
  s.recordSave({ id: "b", name: "B" }, "file1", 9);
  s.pause();
  f.advance(1000);
  s.recordSave({ id: "a", name: "A" }, "paused", 8);
  s.resume();
  f.advance(1000);
  s.recordSave({ id: "a", name: "A" }, "file2", 0, 2, 1);
  s.stop();
  const records = s.getSnapshot().records;
  expect(totals(records)).toEqual({ files: 3, added: 12, edited: 2, deleted: 1 });
  expect(totals(records, 1001000, 1002000)).toEqual({ files: 2, added: 11, edited: 0, deleted: 0 });
  expect(
    byWorkspace(records).map(({ name, files, added }) => ({
      name,
      files,
      added,
    })),
  ).toEqual([
    { name: "A", files: 2, added: 3 },
    { name: "B", files: 1, added: 9 },
  ]);
  expect(records[0].elapsedMs).toBe(2000);
  expect(
    records[0].events.filter((e) => e.kind !== "save").map((e) => e.kind),
  ).toEqual(["start", "pause", "resume", "stop"]);
});
it("uses the true deadline after suspension, emits one completion and excludes a late save", async () => {
  const f = await fixture();
  const s = f.session;
  s.configure({ minutes: 1, reminderMinutes: 0, toastSeconds: 2 });
  s.start({ id: "a", name: "A" });
  f.advance(61000);
  s.recordSave({ id: "a", name: "A" }, "late", 1);
  s.tick();
  s.stop();
  expect(s.getSnapshot().active).toBeUndefined();
  expect(s.getSnapshot().records[0].endedAt).toBe(1060000);
  expect(totals(s.getSnapshot().records)).toEqual({ files: 0, added: 0, edited: 0, deleted: 0 });
  expect(f.notice).toHaveBeenCalledTimes(1);
  expect(f.notice.mock.calls[0][0]).toBe("complete");
});
it("reminds once after delayed ticks and uses only active time across pauses", async () => {
  const f = await fixture();
  const s = f.session;
  s.configure({ minutes: 10, reminderMinutes: 1, toastSeconds: 4 });
  s.start({ id: "a", name: "A" });
  f.advance(185000);
  s.tick();
  s.tick();
  expect(f.notice).toHaveBeenCalledTimes(1);
  s.pause();
  f.advance(600000);
  s.tick();
  expect(f.notice).toHaveBeenCalledTimes(1);
  expect(elapsed(s.getSnapshot().active!, f.now())).toBe(185000);
  s.resume();
  f.advance(55000);
  s.tick();
  expect(f.notice).toHaveBeenCalledTimes(2);
});
it("validates settings and rejects a start with no workspace", async () => {
  const f = await fixture();
  const s = f.session;
  for (const minutes of [0, 181, 1.5, NaN, Infinity])
    expect(s.configure({ minutes, reminderMinutes: 5, toastSeconds: 8 })).toBe(
      false,
    );
  s.start(undefined);
  expect(s.getSnapshot().active).toBeUndefined();
  s.start({ id: "a", name: "A" });
  expect(s.configure({ minutes: 5, reminderMinutes: 1, toastSeconds: 2 })).toBe(
    false,
  );
});
it("retains failed records and retries coalesced latest state", async () => {
  let fail = true;
  const save = vi.fn(async (_record: FocusRecord) => {
    if (fail) throw Error("disk full");
  });
  const f = await fixture({ load: async () => [], save });
  const s = f.session;
  s.start({ id: "a", name: "A" });
  await vi.waitFor(() => expect(s.getSnapshot().error).not.toBe(""));
  s.recordSave({ id: "a", name: "A" }, "file", 1);
  s.stop();
  await vi.waitFor(() => expect(s.getSnapshot().pending).toBe(false));
  expect(totals(s.getSnapshot().records).added).toBe(1);
  fail = false;
  s.retry();
  await vi.waitFor(() => expect(s.getSnapshot().error).toBe(""));
  expect(save.mock.lastCall?.[0]).toMatchObject({ status: "stopped" });
});
it("serializes storage and never loses an update that arrives during a save", async () => {
  let release: (() => void) | undefined;
  const saved: FocusRecord[] = [];
  const f = await fixture({
    load: async () => [],
    save: async (r) => {
      saved.push(r);
      if (saved.length === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    },
  });
  f.session.start({ id: "a", name: "A" });
  f.session.recordSave({ id: "a", name: "A" }, "file", 2);
  f.session.stop();
  expect(saved).toHaveLength(1);
  release!();
  await vi.waitFor(() => expect(f.session.getSnapshot().pending).toBe(false));
  expect(saved).toHaveLength(2);
  expect(saved[1].status).toBe("stopped");
  expect(totals([saved[1]]).added).toBe(2);
});
it("recovers a running checkpoint as interrupted without restarting an old workspace", async () => {
  const f = await fixture();
  f.session.start({ id: "a", name: "A" });
  f.advance(30000);
  f.session.tick();
  await vi.waitFor(() => expect(f.session.getSnapshot().pending).toBe(false));
  const recovered = await fixture(f.adapter);
  expect(recovered.session.getSnapshot().active).toBeUndefined();
  expect(recovered.session.getSnapshot().records[0]).toMatchObject({
    status: "interrupted",
    endedAt: 1030000,
    elapsedMs: 30000,
  });
});
it("load failures remain visible and retry does not overwrite history", async () => {
  let fail = true;
  const f = await fixture({
    load: async () => {
      if (fail) throw Error("unavailable");
      return [];
    },
    save: async () => {},
  });
  expect(f.session.getSnapshot().ready).toBe(false);
  f.session.start({ id: "a", name: "A" });
  expect(f.session.getSnapshot().active).toBeUndefined();
  fail = false;
  f.session.retry();
  await vi.waitFor(() => expect(f.session.getSnapshot().ready).toBe(true));
});

it("keeps same-named workspace instances separate across application restarts", async () => {
  const first = await fixture();
  first.session.start({ id: "workspace-1", name: "Same name" });
  first.session.recordSave(
    { id: "workspace-1", name: "Same name" },
    "shared-file",
    1,
  );
  first.session.stop();
  await vi.waitFor(() =>
    expect(first.session.getSnapshot().pending).toBe(false),
  );
  const next = await fixture(first.adapter);
  next.session.start({ id: "workspace-1", name: "Same name" });
  next.session.recordSave(
    { id: "workspace-1", name: "Same name" },
    "shared-file",
    2,
  );
  next.session.stop();
  expect(byWorkspace(next.session.getSnapshot().records)).toHaveLength(2);
  expect(totals(next.session.getSnapshot().records)).toEqual({
    files: 2,
    added: 3, edited: 0, deleted: 0,
  });
});
