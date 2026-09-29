import { expect, it, vi } from "vitest";
import { PomodoroCollection } from "./pomodoro-collection";
import {
  totals,
  type FocusRecord,
  type FocusStorage,
} from "./pomodoro-session";
async function fixture() {
  let now = 1000000,
    fail = false,
    concurrent = 0,
    peak = 0;
  const data = new Map<string, FocusRecord>();
  const storage: FocusStorage = {
    load: async () => [...data.values()],
    save: async (record) => {
      peak = Math.max(peak, ++concurrent);
      await Promise.resolve();
      concurrent--;
      if (fail) throw Error("disk");
      data.set(record.id, structuredClone(record));
    },
  };
  const notice = vi.fn(),
    error = vi.fn();
  const group = new PomodoroCollection(storage, notice, error, () => now);
  await group.initialize();
  return {
    group,
    storage,
    data,
    notice,
    error,
    advance: (ms: number) => (now += ms),
    fail: (next: boolean) => (fail = next),
    peak: () => peak,
  };
}
async function ready(group: PomodoroCollection, id: string) {
  const session = group.get(id)!;
  await vi.waitFor(() => expect(session.getSnapshot().ready).toBe(true));
  return session;
}
it("keeps independent background clocks and ends only the explicitly closed timer", async () => {
  const f = await fixture();
  const a = await f.group.create(),
    b = await f.group.create();
  const first = await ready(f.group, a.id),
    second = await ready(f.group, b.id);
  first.start({ id: "w", name: "W" });
  second.start({ id: "w", name: "W" });
  first.pause();
  f.group.recordSave({ id: "w", name: "W" }, "one", 2);
  expect(totals([first.getSnapshot().active!]).added).toBe(0);
  expect(totals([second.getSnapshot().active!]).added).toBe(2);
  first.resume();
  f.advance(10000);
  f.group.tick();
  expect(first.getSnapshot().now).toBe(second.getSnapshot().now);
  expect(await f.group.close(a.id)).toBe(true);
  expect(f.group.get(a.id)).toBeUndefined();
  expect(f.group.getSnapshot().map((p) => p.id)).toEqual([b.id]);
  expect(second.getSnapshot().active?.status).toBe("running");
  const saved = [...f.data.values()].find((r) => r.timerId === a.id)!;
  expect(saved.status).toBe("stopped");
  expect(saved.elapsedMs).toBe(10000);
  expect(saved.events.at(-1)?.kind).toBe("stop");
  f.advance(60000);
  f.group.tick();
  expect(f.notice).not.toHaveBeenCalled();
  expect(f.peak()).toBe(1);
});
it("preserves a failed final save in its page until close can succeed, without restoring closed clocks", async () => {
  const f = await fixture(),
    a = await f.group.create();
  const first = await ready(f.group, a.id);
  first.start({ id: "w", name: "W" });
  await vi.waitFor(() => expect(first.getSnapshot().pending).toBe(false));
  f.fail(true);
  expect(await f.group.close(a.id)).toBe(false);
  expect(f.group.get(a.id)).toBe(first);
  expect(first.getSnapshot().active).toBeUndefined();
  expect(first.getSnapshot().records[0].status).toBe("stopped");
  expect(f.error).toHaveBeenCalled();
  f.fail(false);
  expect(await f.group.close(a.id)).toBe(true);
  const restarted = new PomodoroCollection(f.storage, vi.fn(), vi.fn());
  await restarted.initialize();
  expect(restarted.getSnapshot()).toEqual([]);
  const next = await restarted.create();
  expect(next.id).not.toBe(a.id);
  expect(next.ordinal).toBeGreaterThan(a.ordinal);
  const newClock = await ready(restarted, next.id);
  expect(newClock.getSnapshot().active).toBeUndefined();
  expect(newClock.getSnapshot().records[0].timerId).toBe(a.id);
});
it("closes idle pages and retries initial storage failures", async () => {
  let fail = true;
  const group = new PomodoroCollection(
    {
      load: async () => {
        if (fail) throw Error("disk");
        return [];
      },
      save: async () => {},
    },
    vi.fn(),
    vi.fn(),
  );
  await expect(group.create()).rejects.toThrow("disk");
  fail = false;
  const page = await group.create();
  await ready(group, page.id);
  expect(await group.close(page.id)).toBe(true);
  expect(group.getSnapshot()).toEqual([]);
});
