import { afterEach, expect, it, vi } from "vitest";
import { defaultUpdates, UpdateSession, validFeed, type Release, type UpdateClient } from "./update-session";
import { releaseLines } from "./UpdateDialog";
import validateConfig from "../../lib/generated/config-validator.js";
import defaults from "../../../config/defaults.json";

const release: Release = { version: "0.0.20", notes: "升级说明" };
const custom = "https://example.org/latest.json";
function fixture() {
  const check = vi.fn<UpdateClient["check"]>().mockResolvedValue(release);
  const install = vi.fn<UpdateClient["install"]>();
  const toast = vi.fn();
  const session = new UpdateSession({ check, install }, toast);
  return { session, check, install, toast };
}
afterEach(() => {
  vi.useRealTimers();
});

it("checks on startup and periodically, keeps Later accessible and only announces new versions once", async () => {
  vi.useFakeTimers();
  const { session, check, toast } = fixture();
  session.configure(defaultUpdates, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(check).toHaveBeenCalledWith(null);
  expect(toast).toHaveBeenCalledWith(release.version);
  expect(session.getSnapshot()).toMatchObject({ open: false, badge: release });
  session.show();
  await vi.advanceTimersByTimeAsync(6 * 3600000);
  expect(check).toHaveBeenCalledTimes(1);
  session.later();
  expect(session.getSnapshot().badge).toEqual(release);
  await vi.advanceTimersByTimeAsync(6 * 3600000);
  expect(toast).toHaveBeenCalledTimes(1);
  check.mockResolvedValue({ ...release, version: "0.0.21" });
  await vi.advanceTimersByTimeAsync(6 * 3600000);
  expect(toast).toHaveBeenLastCalledWith("0.0.21");
  session.dispose();
  await vi.advanceTimersByTimeAsync(6 * 3600000);
  expect(check).toHaveBeenCalledTimes(3);
});

it("allows manual checks with both schedules off, rejects stale and dismissed responses", async () => {
  vi.useFakeTimers();
  const { session, check } = fixture();
  session.configure({ ...defaultUpdates, startup: false, intervalHours: 0 }, true);
  await vi.advanceTimersByTimeAsync(24 * 3600000);
  expect(check).not.toHaveBeenCalled();
  let complete!: (release: Release | null) => void;
  check.mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  const pending = session.manual();
  await session.check(custom);
  complete(null);
  await pending;
  expect(session.getSnapshot()).toMatchObject({ source: custom, release, open: true });
  const later = session.manual();
  session.later();
  await later;
  expect(session.getSnapshot()).toMatchObject({ open: false, phase: "idle" });
});

it("persists skip only on success, suppresses matching versions after restart and allows a manual override", async () => {
  vi.useFakeTimers();
  const { session } = fixture();
  await session.manual();
  await session.skip(async () => false);
  expect(session.getSnapshot()).toMatchObject({ open: true, badge: release, error: "skip" });
  const save = vi.fn().mockResolvedValue(true);
  await session.skip(save);
  expect(save).toHaveBeenCalledWith(release.version);
  expect(session.getSnapshot().badge).toBeUndefined();
  const next = fixture();
  next.session.configure({ ...defaultUpdates, skippedVersion: release.version }, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(next.toast).not.toHaveBeenCalled();
  expect(next.session.getSnapshot().badge).toBeUndefined();
  await next.session.manual();
  expect(next.session.getSnapshot()).toMatchObject({ open: true, release });
  next.session.dispose();
});

it("keeps the previous badge after network failure and blocks concurrent or unsafe installs", async () => {
  const { session, check, install } = fixture();
  await session.manual();
  check.mockRejectedValueOnce("network");
  await session.manual();
  expect(session.getSnapshot()).toMatchObject({ badge: release, phase: "failed", error: "network" });
  await session.check(custom);
  await session.install(true);
  expect(install).not.toHaveBeenCalled();
  let fail!: () => void;
  install.mockImplementation(
    (_source, _version, progress) =>
      new Promise((_ok, reject) => {
        progress(42);
        fail = () => reject("signature");
      }),
  );
  const running = session.install(false);
  session.later();
  await session.install(false);
  expect(session.getSnapshot()).toMatchObject({ open: true, phase: "installing", progress: 42 });
  expect(install).toHaveBeenCalledTimes(1);
  expect(install).toHaveBeenCalledWith(custom, release.version, expect.any(Function));
  fail();
  await running;
  expect(session.getSnapshot()).toMatchObject({
    open: true,
    phase: "available",
    error: "signature",
    release,
  });
  check.mockResolvedValue({ ...release, unavailable: "unsigned" });
  await session.manual();
  await session.install(false);
  expect(install).toHaveBeenCalledTimes(1);
});

it("accepts older settings and limits the schedule and sources", () => {
  const { updates, ...old } = defaults;
  expect(validateConfig(old)).toBe(true);
  expect(validateConfig({ ...old, updates: { ...updates, intervalHours: 2 } })).toBe(false);
  expect(validFeed(custom)).toBe(true);
  for (const url of ["", "https://a:b@host/file", "https://host/?token=x", "file:///path", "http://host"])
    expect(validFeed(url)).toBe(false);
});
it("selects localized release text and removes repository links and download sections", () => {
  const notes =
    "### 功能\n- **选择** [`abcdef0`](https://example.com)\n<details>\n<summary>English</summary>\n- Select\n</details>\n### Downloads";
  expect(releaseLines(notes, false)).toEqual(["### 功能", "- 选择"]);
  expect(releaseLines(notes, true)).toEqual(["- Select"]);
});
