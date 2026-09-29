import { afterEach, expect, it, vi } from "vitest";
import type { RefObject } from "react";
import type { DragDropEvent } from "@tauri-apps/api/webview";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
const env = vi.hoisted(() => ({
  callback: undefined as undefined | ((event: { payload: DragDropEvent }) => void),
  cleanups: [] as (() => void)[],
  stop: vi.fn(),
  hover: vi.fn(),
}));
vi.mock("react", () => ({
  useRef: (value: unknown) => ({ current: value }),
  useState: () => [false, env.hover],
  useEffect: (effect: () => undefined | (() => void)) => {
    const cleanup = effect();
    if (cleanup) env.cleanups.push(cleanup);
  },
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async (callback: typeof env.callback) => {
    env.callback = callback;
    return env.stop;
  } }),
}));
vi.mock("../../lib/desktop", () => ({ native: true, errorText: String }));
vi.mock("../../lib/i18n", () => ({ t: (text: string) => text }));
import { useFileDrop } from "./use-file-drop";
const target = { current: { getBoundingClientRect: () => ({ left: 10, right: 110, top: 20, bottom: 120, width: 100, height: 100 }) } } as RefObject<HTMLElement>;
it("does not activate the file sidebar for an internal drag or a modal covering it", () => {
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  const modal = vi.fn((): object | null => null);
  vi.stubGlobal("document", { querySelector: modal });
  const drop = vi.fn(async () => {}), error = vi.fn();
  useFileDrop(target, true, drop, error);
  env.callback!({ payload: { type: "enter", paths: [], position: new PhysicalPosition(30, 60) } });
  env.callback!({ payload: { type: "over", position: new PhysicalPosition(30, 60) } });
  expect(env.hover).not.toHaveBeenCalledWith(true);
  modal.mockReturnValue({ role: "dialog" });
  env.callback!({ payload: { type: "enter", paths: ["/a.wav"], position: new PhysicalPosition(30, 60) } });
  expect(env.hover).not.toHaveBeenCalledWith(true);
  env.callback!({ payload: { type: "drop", paths: ["/a.wav"], position: new PhysicalPosition(30, 60) } });
  expect(drop).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});
afterEach(() => { env.cleanups.splice(0).forEach((cleanup) => cleanup()); vi.unstubAllGlobals(); vi.clearAllMocks(); });
it("accepts deduplicated native files and directories only within the sidebar at physical scale", async () => {
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  const drop = vi.fn(async () => {}), error = vi.fn();
  useFileDrop(target, true, drop, error);
  env.callback!({ payload: { type: "enter", paths: ["/a.wav"], position: new PhysicalPosition(30, 60) } });
  expect(env.hover).toHaveBeenLastCalledWith(true);
  env.callback!({ payload: { type: "drop", paths: ["/a.wav", "/folder", "/a.wav"], position: new PhysicalPosition(30, 60) } });
  expect(drop).toHaveBeenCalledWith(["/a.wav", "/folder"]);
  env.callback!({ payload: { type: "drop", paths: ["/outside.wav"], position: new PhysicalPosition(220, 60) } });
  expect(drop).toHaveBeenCalledTimes(1);
  expect(error).not.toHaveBeenCalled();
  await Promise.resolve();
  env.cleanups.splice(0).forEach((cleanup) => cleanup());
  expect(env.stop).toHaveBeenCalledTimes(1);
  env.callback!({ payload: { type: "drop", paths: ["/late.wav"], position: new PhysicalPosition(30, 60) } });
  expect(drop).toHaveBeenCalledTimes(1);
});
it("rejects a drop while a draft or operation is active and cleans up a late subscription", async () => {
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  const drop = vi.fn(async () => {}), error = vi.fn();
  useFileDrop(target, false, drop, error);
  env.callback!({ payload: { type: "drop", paths: ["/a.wav"], position: new PhysicalPosition(30, 60) } });
  expect(drop).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledTimes(1);
  env.cleanups.splice(0).forEach((cleanup) => cleanup());
  await Promise.resolve();
  expect(env.stop).toHaveBeenCalledTimes(1);
});
