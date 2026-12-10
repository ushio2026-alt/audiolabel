// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { readAppInfo } from "../../lib/app-info";
import { AboutAudioLabel } from "./AboutAudioLabel";

vi.mock("../../lib/app-info", () => ({ readAppInfo: vi.fn() }));

it("shows pending, failure and retry before displaying the actual version", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  let reject!: (error: Error) => void;
  vi.mocked(readAppInfo).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  try {
    await act(async () => root.render(<AboutAudioLabel platform="macos" architecture="aarch64" debugBuild={false} />));
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => reject(new Error("unavailable")));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.querySelector("dd")).toBeNull();
    vi.mocked(readAppInfo).mockResolvedValueOnce({ name: "AudioLabel", version: "2.3.4" });
    await act(async () => host.querySelector("button")!.click());
    expect(host.querySelector("dd")?.textContent).toBe("2.3.4");
    expect(host.textContent).toContain("macOS · aarch64");
    expect(host.textContent).toContain("发布构建");
    expect(host.querySelector("time")?.dateTime).toBe(__BUILD_TIME__);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
