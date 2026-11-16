// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "../../App";
import { client } from "../../lib/desktop";

it("shares focus between V and the toolbar, respects editing and preserves selection and playback while navigating", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const captures = new Set<number>(); const proto = HTMLElement.prototype;
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ scrollIntoView() {}, scrollTo() {},
    setPointerCapture(id: number) { captures.add(id); }, hasPointerCapture(id: number) { return captures.has(id); },
    releasePointerCapture(id: number) { captures.delete(id); },
  })) { originals.set(name, Object.getOwnPropertyDescriptor(proto, name)); Object.defineProperty(proto, name, { configurable: true, value }); }
  const styleProto = Object.getPrototypeOf(document.createElement("div").style);
  const left = Object.getOwnPropertyDescriptor(styleProto, "left")!;
  Object.defineProperty(styleProto, "left", { configurable: true, get: left.get, set(value) { try { left.set!.call(this, value); } catch { /* jsdom calc parsing */ } } });
  let frameId = 0; const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++frameId, fn); return frameId; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const draw = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(0)); };
  const play = vi.spyOn(client, "play");
  const stop = vi.spyOn(client, "stop");
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === name || b.textContent === name)!;
  const view = () => [...host.querySelectorAll('.overview-track [role="slider"]')].map(el => Number(el.getAttribute("aria-valuenow")));
  const key = (target: Element = document.body, composing = false) => target.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV", key: "v", isComposing: composing, bubbles: true, cancelable: true }));
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { button: 0, clientX: x, clientY: 50, bubbles: true, cancelable: true });
    Object.defineProperty(event, "pointerId", { value: 1 }); host.querySelector(".plot-overlays")!.dispatchEvent(event);
  };
  try {
    await act(async () => root.render(<App />));
    await act(async () => button("加载演示工作区").click());
    expect(view()).toEqual([0, 8]);
    await act(async () => { pointer("pointerdown", 200); pointer("pointermove", 400); pointer("pointerup", 400); });
    await act(async () => { key(); }); expect(view()).toEqual([2, 4]);
    await act(async () => button("显示全文件").click());
    await act(async () => { key(host.querySelector('input[aria-label="选区起点"]')!); key(document.body, true); });
    expect(view()).toEqual([0, 8]);
    await act(async () => button("聚焦显示").click()); expect(view()).toEqual([2, 4]);
    await act(async () => button("显示全文件").click());
    // A wheel frame must not overwrite an immediately following focus command.
    await act(async () => {
      host.querySelector(".plot-overlays")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: 400, bubbles: true, cancelable: true }));
      key(); draw();
    });
    expect(view()).toEqual([2, 4]);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="选区起点"]')!.value).toBe("2.000");
    expect(play).not.toHaveBeenCalled();
    await act(async () => button("显示全文件").click());
    await act(async () => { pointer("pointerdown", 300); pointer("pointerup", 300); });
    await act(async () => { key(); }); expect(view()).toEqual([3, 8]);
    const before = view();
    await act(async () => {
      host.querySelector(".plot-overlays")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: 200, bubbles: true, cancelable: true })); draw();
    });
    expect(view()[1] - view()[0]).toBeLessThan(before[1] - before[0]);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="选区起点"]')!.value).toBe("3.000");
    expect(play).not.toHaveBeenCalled();
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true }));
    });
    expect(play).toHaveBeenCalledTimes(1);
    const stopCount = stop.mock.calls.length;
    await act(async () => {
      host.querySelector(".plot-overlays")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: 200, bubbles: true, cancelable: true })); draw();
      key();
    });
    expect(play).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(stopCount);
  } finally {
    await act(async () => root.unmount()); host.remove(); Object.defineProperty(styleProto, "left", left);
    for (const [name, descriptor] of originals) { if (descriptor) Object.defineProperty(proto, name, descriptor); else Reflect.deleteProperty(proto, name); }
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
}, 20000);
