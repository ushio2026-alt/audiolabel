import { afterEach, expect, it, vi } from "vitest";
import config from "../../../config/defaults.json";
import type { AppConfig } from "../../lib/contracts";
import { LivePreferences } from "./live-preferences";
import { appearanceDefaults } from "./appearance";
import type { Outcome } from "../session/annotation-session";
afterEach(() => vi.useRealTimers());
it("coalesces immediate preferences without saving unrelated drafts", async () => {
  vi.useFakeTimers();
  let stored = structuredClone(config) as AppConfig;
  const save = vi.fn(async (next: AppConfig) => {
    stored = next;
    return { ok: true } as const;
  });
  const writer = new LivePreferences(() => stored, save, vi.fn());
  writer.change({ appearance: { ...appearanceDefaults, fontSize: 13 } });
  writer.change({ theme: "light" });
  writer.change({ appearance: { ...appearanceDefaults, fontSize: 16 } });
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledTimes(1);
  expect(stored.appearance?.fontSize).toBe(16);
  expect(stored.workspace.theme).toBe("light");
  expect(stored.audio).toEqual(config.audio);
  writer.dispose();
});
it("serializes saves and merges the latest queued change with the successful state", async () => {
  vi.useFakeTimers();
  let stored = structuredClone(config) as AppConfig;
  let release!: (value: Outcome) => void;
  const save = vi.fn(async (next: AppConfig) => {
    if (save.mock.calls.length === 1)
      await new Promise<Outcome>((resolve) => {
        release = resolve;
      });
    stored = next;
    return { ok: true } as const;
  });
  const writer = new LivePreferences(() => stored, save, vi.fn());
  writer.change({ theme: "light" });
  await vi.advanceTimersByTimeAsync(0);
  writer.change({
    appearance: { ...appearanceDefaults, accentColor: "#ff0000" },
  });
  writer.change({ appearance: { ...appearanceDefaults, accentColor: null } });
  expect(save).toHaveBeenCalledTimes(1);
  release({ ok: true });
  await vi.runAllTimersAsync();
  expect(save).toHaveBeenCalledTimes(2);
  expect(stored.workspace.theme).toBe("light");
  expect(stored.appearance?.accentColor).toBeNull();
  writer.dispose();
});
it("reports persistence failure and retains the previous valid configuration", async () => {
  vi.useFakeTimers();
  const stored = structuredClone(config) as AppConfig;
  const status = vi.fn();
  const writer = new LivePreferences(
    () => stored,
    async () => {
      throw new Error("disk full");
    },
    status,
  );
  writer.change({ theme: "light" });
  await vi.advanceTimersByTimeAsync(0);
  expect(stored.workspace.theme).toBe(config.workspace.theme);
  expect(status).toHaveBeenLastCalledWith(false, "disk full");
  writer.dispose();
});
it("disposes pending work when its owner unmounts", async () => {
  vi.useFakeTimers();
  const save = vi.fn(async () => ({ ok: true }) as const);
  const writer = new LivePreferences(() => config as AppConfig, save, vi.fn());
  writer.change({ theme: "light" });
  writer.dispose();
  await vi.runAllTimersAsync();
  expect(save).not.toHaveBeenCalled();
});
it("persists time preferences across owners without replacing other editor settings", async () => {
  vi.useFakeTimers();
  let stored = { ...structuredClone(config), editor: { mode: "both", time: { format: "clock" } } } as AppConfig;
  const save = vi.fn(async (next: AppConfig) => { stored = structuredClone(next); return { ok: true } as const; });
  const writer = new LivePreferences(() => stored, save, vi.fn());
  writer.change({ time: { tickStep: 0.1 } });
  writer.change({ time: { precision: "6" } });
  await vi.runAllTimersAsync();
  writer.dispose();
  expect(stored.editor?.time).toEqual({ format: "clock", precision: "6", tickStep: 0.1 });
  expect(stored.editor?.mode).toBe("both");
});
it("merges queued time fields after a slow save without reverting other preferences", async () => {
  vi.useFakeTimers();
  let stored = structuredClone(config) as AppConfig;
  let release!: () => void;
  const save = vi.fn(async (next: AppConfig) => {
    if (save.mock.calls.length === 1) await new Promise<void>(r => { release = r; });
    stored = structuredClone(next);
    return { ok: true } as const;
  });
  const writer = new LivePreferences(() => stored, save, vi.fn());
  writer.change({ time: { tickStep: 0.1 } });
  await vi.advanceTimersByTimeAsync(0);
  writer.change({ time: { format: "clock" } });
  writer.change({ time: { precision: "6" } });
  release(); await vi.runAllTimersAsync();
  expect(stored.editor?.time).toEqual({ tickStep: 0.1, format: "clock", precision: "6" });
  expect(save).toHaveBeenCalledTimes(2);
  writer.dispose();
});
it("saves status icon replacements and resets without changing unrelated preferences", async () => {
  vi.useFakeTimers();
  let stored: AppConfig = { ...structuredClone(config as AppConfig), fileStatusIcons: { pending: "old", invalid: "retained" } };
  const writer = new LivePreferences(() => stored, async next => { stored = next; return { ok: true }; }, vi.fn());
  writer.change({ fileStatusIcons: { pending: "new", invalid: "retained" } });
  writer.change({ theme: "light" });
  await vi.runAllTimersAsync();
  expect(stored.fileStatusIcons).toEqual({ pending: "new", invalid: "retained" });
  expect(stored.workspace.theme).toBe("light");
  writer.change({ fileStatusIcons: {} }); await vi.runAllTimersAsync();
  expect(stored.fileStatusIcons).toEqual({});
  expect(stored.audio).toEqual(config.audio);
  writer.dispose();
});
it("keeps the previous status icon after a failed save and permits retry", async () => {
  vi.useFakeTimers();
  let stored = { ...structuredClone(config as AppConfig), fileStatusIcons: { pending: "old" } };
  const status = vi.fn(); let fail = true;
  const writer = new LivePreferences(() => stored, async next => {
    if (fail) throw new Error("disk full");
    stored = next as typeof stored; return { ok: true };
  }, status);
  writer.change({ fileStatusIcons: { pending: "new" } }); await vi.runAllTimersAsync();
  expect(stored.fileStatusIcons.pending).toBe("old"); expect(status).toHaveBeenLastCalledWith(false, "disk full");
  fail = false; writer.change({ fileStatusIcons: { pending: "new" } }); await vi.runAllTimersAsync();
  expect(stored.fileStatusIcons.pending).toBe("new"); writer.dispose();
});

it("coalesces icon size with icon replacements and retains the saved size after failure", async () => {
  vi.useFakeTimers();
  let stored: AppConfig = { ...structuredClone(config as AppConfig), fileStatusIconSize: 16 };
  let fail = false;
  const writer = new LivePreferences(() => stored, async next => {
    if (fail) throw new Error("disk full");
    stored = next; return { ok: true };
  }, vi.fn());
  writer.change({ fileStatusIconSize: 24 }); writer.change({ fileStatusIcons: { pending: "new" } });
  await vi.runAllTimersAsync();
  expect(stored.fileStatusIconSize).toBe(24); expect(stored.fileStatusIcons?.pending).toBe("new");
  expect(stored.audio).toEqual(config.audio);
  fail = true; writer.change({ fileStatusIconSize: 12 }); await vi.runAllTimersAsync();
  expect(stored.fileStatusIconSize).toBe(24);
  fail = false; writer.change({ fileStatusIconSize: 16 }); await vi.runAllTimersAsync();
  expect(stored.fileStatusIconSize).toBe(16); writer.dispose();
});

it("reports native structured save failures through the status callback", async () => {
  vi.useFakeTimers();
  const status = vi.fn();
  const writer = new LivePreferences(() => structuredClone(config as AppConfig), async () => {
    throw { code: "Io", message: "无法保存设置：磁盘已满" };
  }, status);
  writer.change({ theme: "light" });
  await vi.runAllTimersAsync();
  expect(status).toHaveBeenLastCalledWith(false, "无法保存设置：磁盘已满");
  writer.dispose();
});

it("merges drawing changes from quick controls with saved settings and queued ruler changes", async () => {
  vi.useFakeTimers();
  let stored: AppConfig = { ...structuredClone(config as AppConfig), editor: { display: { palette: "gray" } } };
  const writer = new LivePreferences(() => stored, async next => { stored = next; return { ok: true }; }, vi.fn());
  writer.change({ display: { fftSize: 1024 }, mode: "both" });
  writer.change({ display: { zeroPadding: 1 }, markers: false, snap: false });
  writer.change({ time: { precision: "6" } });
  await vi.runAllTimersAsync();
  expect(stored.editor).toEqual({
    display: { palette: "gray", fftSize: 1024, zeroPadding: 1 }, mode: "both", markers: false, snap: false,
    time: { precision: "6" },
  });
});
