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
