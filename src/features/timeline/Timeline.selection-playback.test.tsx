// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "../../App";
import { client } from "../../lib/desktop";
import { ListeningSession } from "./listening-session";

it.each(["playing-drag-gain", "playing-drag-file", "gain-preview", "gain-cancel", "seek-start", "seek-end", "free-boundary", "missing-up", "late-up", "playing-next", "blur-cancel", "stale-capture", "down-space-move-up", "not-yet-drawn", "released"])("orders real timeline selection and playback: %s", async mode => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const captures = new Set<number>();
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++frameId, fn); return frameId; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const draw = () => { const ready = [...frames.values()]; frames.clear(); ready.forEach(fn => fn(0)); };
  const proto = HTMLElement.prototype;
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ scrollIntoView() {}, scrollTo() {},
    setPointerCapture(id: number) { captures.add(id); },
    hasPointerCapture(id: number) { return captures.has(id); },
    releasePointerCapture(id: number) { captures.delete(id); },
  })) { originals.set(name, Object.getOwnPropertyDescriptor(proto, name)); Object.defineProperty(proto, name, { configurable: true, value }); }
  const styleProto = Object.getPrototypeOf(document.createElement("div").style);
  const left = Object.getOwnPropertyDescriptor(styleProto, "left")!;
  Object.defineProperty(styleProto, "left", { configurable: true, get: left.get, set(value) { try { left.set!.call(this, value); } catch { /* jsdom CSS calc limitation */ } } });
  let status = { playing: false, position: 0, error: null };
  const monitor = vi.spyOn(ListeningSession.prototype, "start");
  const configure = vi.spyOn(client, "configurePlayback");
  const measure = vi.spyOn(client, "measureSelectionPeak");
  const play = vi.spyOn(client, "play").mockImplementation(async (_id, start) => { status = { ...status, playing: true, position: start }; });
  vi.spyOn(client, "stop").mockImplementation(async () => { status = { ...status, playing: false }; });
  vi.spyOn(client, "playback").mockImplementation(async () => ({ ...status }));
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
  const key = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
  const pointer = (type: string, x: number) => {
    const e = new MouseEvent(type, { button: 0, clientX: x, clientY: 50, bubbles: true, cancelable: true });
    Object.defineProperty(e, "pointerId", { value: 1 });
    host.querySelector(".plot-overlays")!.dispatchEvent(e);
  };
  try {
    await act(async () => root.render(<App />)); await settle();
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "加载演示工作区")!.click()); await settle();
    if (mode.startsWith("playing-drag-")) {
      const listening = monitor.mock.contexts.at(-1) as ListeningSession;
      const scoped = mode === "playing-drag-gain";
      await act(async () => listening.update({ selectionOnly: scoped, fullScale: true }));
      await act(async () => { pointer("pointerdown", 50); pointer("pointermove", 700); pointer("pointerup", 700); });
      await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([0.5, 7]);
      configure.mockClear();
      measure.mockClear();
      await act(async () => { pointer("pointerdown", 200); pointer("pointermove", 400); draw(); });
      await settle();
      await act(async () => { pointer("pointerup", 400); });
      await settle();
      expect(status.playing).toBe(true);
      expect(play).toHaveBeenCalledTimes(1);
      expect(configure).not.toHaveBeenCalled();
      expect(measure).not.toHaveBeenCalled();
      await act(async () => { key(); });
      await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 4]);
      if (scoped) {
        expect(configure.mock.calls.at(-1)?.[0].selection).toEqual([2, 4]);
        expect(measure.mock.calls.at(-1)?.[1]).toEqual([2, 4]);
      }
      return;
    }
    if (mode.startsWith("gain-")) {
      const listening = monitor.mock.contexts.at(-1) as ListeningSession;
      await act(async () => listening.update({ selectionOnly: true, gainDb: 12 }));
      await act(async () => { pointer("pointerdown", 50); pointer("pointermove", 100); pointer("pointerup", 100); });
      await settle();
      expect(configure.mock.calls.at(-1)?.[0].selection).toEqual([0.5, 1]);
      await act(async () => { pointer("pointerdown", 200); pointer("pointermove", 400); draw(); });
      expect(captures.size).toBe(1);
      await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 4]);
      expect(configure.mock.calls.at(-1)?.[0]).toMatchObject({ selectionOnly: true, selection: [2, 4], gainDb: 12 });
      expect(measure.mock.calls.at(-1)).toEqual([0, [2, 4]]);
      expect(measure.mock.invocationCallOrder.at(-1)).toBeLessThan(play.mock.invocationCallOrder.at(-1)!);
      await act(async () => { key(); });
      await act(async () => {
        if (mode === "gain-cancel") window.dispatchEvent(new Event("blur"));
        else pointer("pointerup", 400);
      });
      await settle();
      const expected = mode === "gain-cancel" ? [0.5, 1] : [2, 4];
      expect(configure.mock.calls.at(-1)?.[0].selection).toEqual(expected);
      expect(measure.mock.calls.at(-1)?.[1]).toEqual(expected);
      expect(measure.mock.calls.filter(([, range]) => range[0] === 2)).toHaveLength(1);
      return;
    }
    await act(async () => { pointer("pointerdown", 50); pointer("pointermove", 700); pointer("pointerup", 700); });
    if (mode === "seek-start" || mode === "seek-end") {
      const side = mode === "seek-start" ? "起点" : "终点";
      const findButton = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
      expect(host.querySelector(".playhead")).toBeNull();
      await act(async () => findButton(`跳到选区${side}`).click());
      expect.soft(host.querySelector(".playhead")).not.toBeNull();
      await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([0.5, 7]);
      return;
    }
    if (mode === "free-boundary") {
      const edge = host.querySelector<HTMLElement>('.annotation-boundary-handle[data-edge="1"]');
      expect(edge).not.toBeNull();
      await act(async () => { edge!.focus(); edge!.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowLeft", bubbles:true,cancelable:true})); });
      expect(host.querySelector<HTMLInputElement>('input[aria-label="选区终点"]')!.value).toBe("6.999");
      return;
    }
    if (mode === "playing-next" || mode === "down-space-move-up") await act(async () => { key(); });
    const count = play.mock.calls.length;
    await act(async () => {
      pointer("pointerdown", 200);
      if (mode === "stale-capture") pointer("lostpointercapture", 50);
      if (mode !== "down-space-move-up") pointer("pointermove", 400);
      if (mode === "released") pointer("pointerup", 400);
      else if (mode !== "down-space-move-up" && mode !== "not-yet-drawn") draw();
      if (mode === "blur-cancel") window.dispatchEvent(new Event("blur"));
    });
    const input = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!.value;
    const oldStillVisible = ["blur-cancel", "down-space-move-up", "not-yet-drawn"].includes(mode);
    expect([input("选区起点"), input("选区终点")]).toEqual(oldStillVisible ? ["0.500", "7.000"] : ["2.000", "4.000"]);
    const rulerSelection = host.querySelector<HTMLElement>(".time-ruler .ruler-selection")!;
    expect(rulerSelection.style.left).toBe(oldStillVisible ? "6.25%" : "25%");
    expect(rulerSelection.style.width).toBe(oldStillVisible ? "81.25%" : "25%");
    const plotSelection = host.querySelector<HTMLElement>(".track-selection-layer .time-selection")!;
    expect(rulerSelection.style.left).toBe(plotSelection.style.left);
    expect(rulerSelection.style.width).toBe(plotSelection.style.width);
    await act(async () => { key(); });
    expect.soft(captures.size).toBe(["blur-cancel", "released"].includes(mode) ? 0 : 1);
    if (mode === "down-space-move-up") {
      // Native case 123: Space is delivered after down, before delayed move/up.
      expect(play).toHaveBeenCalledTimes(count);
      expect.soft([input("选区起点"), input("选区终点")]).toEqual(["0.500", "7.000"]);
      await act(async () => { pointer("pointermove", 400); pointer("pointerup", 400); });
      expect(captures.size).toBe(0);
      expect.soft([input("选区起点"), input("选区终点")]).toEqual(["2.000", "4.000"]);
      await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 4]);
    } else if (mode === "not-yet-drawn") {
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([0.5, 7]);
      await act(async () => { draw(); });
      expect.soft([input("选区起点"), input("选区终点")]).toEqual(["2.000", "4.000"]);
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([0.5, 7]);
      await act(async () => { key(); }); await act(async () => { key(); });
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 4]);
    } else {
      if (mode === "playing-next") {
        expect(play).toHaveBeenCalledTimes(count);
        await act(async () => { key(); });
      }
      expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual(mode === "blur-cancel" ? [0.5, 7] : [2, 4]);
      if (mode === "late-up") {
        await act(async () => { pointer("pointermove", 650); pointer("pointerup", 650); });
        expect(input("选区终点")).toBe("6.500");
        expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 4]);
        expect(captures.size).toBe(0);
        await act(async () => { key(); }); await act(async () => { key(); });
        expect(play.mock.calls.at(-1)?.slice(1, 3)).toEqual([2, 6.5]);
      }
    }
  } finally {
    await act(async () => root.unmount()); host.remove(); Object.defineProperty(styleProto, "left", left);
    for (const [name, descriptor] of originals) { if (descriptor) Object.defineProperty(proto, name, descriptor); else Reflect.deleteProperty(proto, name); }
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});
