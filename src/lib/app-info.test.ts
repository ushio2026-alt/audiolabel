import { beforeEach, expect, it, vi } from "vitest";
import { getName, getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { readAppInfo } from "./app-info";
import manifest from "../../package.json";
import appConfig from "../../src-tauri/tauri.conf.json";

vi.mock("@tauri-apps/api/app", () => ({ getName: vi.fn(), getVersion: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

it("uses build metadata in a browser without invoking the desktop bridge", async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  expect(await readAppInfo()).toEqual({ name: appConfig.productName, version: manifest.version });
  expect(getVersion).not.toHaveBeenCalled();
  expect(getName).not.toHaveBeenCalled();
});
it("reports the running desktop version even when it differs from frontend metadata", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(getName).mockResolvedValue("AudioLabel");
  vi.mocked(getVersion).mockResolvedValue("9.8.7");
  expect(await readAppInfo()).toEqual({ name: "AudioLabel", version: "9.8.7" });
});
it("does not disguise a failed or empty desktop response as a build version", async () => {
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(getName).mockResolvedValue("AudioLabel");
  vi.mocked(getVersion).mockRejectedValueOnce(new Error("unavailable"));
  await expect(readAppInfo()).rejects.toThrow("unavailable");
  vi.mocked(getVersion).mockResolvedValue("");
  await expect(readAppInfo()).rejects.toThrow("empty");
});
