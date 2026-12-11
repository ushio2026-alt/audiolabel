// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { bindViewportGestures, defaultViewportPreferences, followPlayheadView, focusView, revealAnnotationView, zoomAt } from "./viewport-navigation";
import type { Range } from "./model";

afterEach(() => vi.unstubAllGlobals());
it("zooms around the pointer with bounded time ranges, including tiny files", () => {
  expect(zoomAt([10, 30], 0.5, 0.25, 100)).toEqual([12.5, 22.5]);
  expect(zoomAt([10, 30], 2, 0.25, 100)).toEqual([5, 45]);
  expect(zoomAt([0, 10], 100, 0.5, 100)).toEqual([0, 100]);
  expect(zoomAt([0, 0.005], 0.001, 0.5, 0.005)).toEqual([0, 0.005]);
  expect(zoomAt([0, 1], 0.001, 0, 100)).toEqual([0, 0.01]);
  expect(zoomAt([0, 1], NaN, 0, 100)).toEqual([0, 1]);
});
it("pages a zoomed viewport on playback crossings and loop restarts, respecting manual pans and file bounds", () => {
  expect(followPlayheadView([0, 8], 7.9, 8, 8)).toEqual([0, 8]);
  expect(followPlayheadView([1, 3], 2.9, 3, 8)).toEqual([3, 5]);
  expect(followPlayheadView([5, 7], 6.9, 7.3, 8)).toEqual([6, 8]);
  expect(followPlayheadView([6, 8], 7.9, 1, 8)).toEqual([1, 3]);
  expect(followPlayheadView([0, 2], 5.1, 5.2, 8)).toEqual([0, 2]);
});
it("reveals annotations across zoomed viewport edges and retains a fully visible range", () => {
  const view: Range = [10, 20];
  expect(revealAnnotationView(view, [10, 20], 60)).toBe(view);
  expect(revealAnnotationView(view, [18, 22], 60)).toEqual([15, 25]);
  expect(revealAnnotationView(view, [0, 1], 60)).toEqual([0, 10]);
  expect(revealAnnotationView(view, [58, 60], 60)).toEqual([50, 60]);
  expect(revealAnnotationView(view, [12, 48], 60)).toEqual([12, 48]);
});
it("prioritizes selections, clips padding independently and handles all cursor modes and endpoints", () => {
  const focus = (selection: Range, position: number, patch = {}) => focusView([10, 30], selection, position, 100, { ...defaultViewportPreferences, ...patch });
  expect(focus([20, 24], 50)).toEqual([20, 24]);
  expect(focus([20, 24], 50, { selectionPadding: 0.5 })).toEqual([19.5, 24.5]);
  expect(focus([0.2, 3], 50, { selectionPadding: 1 })).toEqual([0, 4]);
  expect(focus([98, 99.8], 50, { selectionPadding: 1 })).toEqual([97, 100]);
  expect(focus([0, 0], 40)).toEqual([40, 100]);
  expect(focus([0, 0], 40, { playheadFocus: "start" })).toEqual([0, 40]);
  expect(focus([0, 0], 40, { playheadFocus: "center" })).toEqual([30, 50]);
  expect(focus([0, 0], 99, { playheadFocus: "center" })).toEqual([80, 100]);
  expect(focus([0, 0], 100)).toEqual([99.99, 100]);
  expect(focus([0, 0], 0, { playheadFocus: "start" })).toEqual([0, 0.01]);
});

function harness(mode: "direct" | "modifier" | "pinch" = "direct") {
  const element = document.createElement("div"); document.body.append(element);
  const frames = new Map<number, FrameRequestCallback>(); let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  let view: Range = [20, 60], allowed = true;
  const write = vi.fn((next: Range) => { view = next; });
  const binding = bindViewportGestures(element, { duration: 100, read: () => view, write, allowed: () => allowed,
    bounds: () => ({ left: 100, width: 400 }), wheelZoom: mode });
  const draw = () => { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn(0)); };
  const wheel = (init: WheelEventInit = {}, target: HTMLElement = element) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 200, deltaY: -100, ...init });
    target.dispatchEvent(event); return event;
  };
  const gesture = (type: string, scale: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { scale, clientX: 200 }); element.dispatchEvent(event); return event;
  };
  return { element, binding, draw, wheel, gesture, write, frames, get view() { return view; }, block: () => { allowed = false; },
    close: () => { binding.dispose(); element.remove(); } };
}
it("coalesces wheel bursts into one frame, preserves the pointed time and pans horizontally", () => {
  const h = harness();
  try {
    for (let i = 0; i < 10; i++) expect(h.wheel({ deltaY: -0.625, deltaMode: 1 }).defaultPrevented).toBe(true);
    expect(h.frames.size).toBe(1); expect(h.write).not.toHaveBeenCalled();
    h.draw(); expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.view[0] + (h.view[1] - h.view[0]) * 0.25).toBeCloseTo(30);
    expect(h.view[1] - h.view[0]).toBeCloseTo(40 * Math.exp(-0.2));
    const before = h.view;
    h.wheel({ deltaX: 40, deltaY: 0 }); h.draw();
    expect(h.view[0]).toBeCloseTo(before[0] + (before[1] - before[0]) / 10);
    expect(h.view[1] - h.view[0]).toBeCloseTo(before[1] - before[0]);
  } finally { h.close(); }
});
it("preserves ordinary scrolling in modifier mode and supports Ctrl pinch and line/page wheel units", () => {
  const h = harness("modifier");
  try {
    expect(h.wheel().defaultPrevented).toBe(false); expect(h.frames.size).toBe(0);
    expect(h.wheel({ ctrlKey: true, deltaY: -5 }).defaultPrevented).toBe(true); h.draw();
    expect(h.view[1] - h.view[0]).toBeCloseTo(40 * Math.exp(-0.05));
    const width = h.view[1] - h.view[0];
    h.wheel({ metaKey: true, deltaY: 1, deltaMode: 1 }); h.draw();
    expect(h.view[1] - h.view[0]).toBeCloseTo(width * Math.exp(0.16));
    h.wheel({ metaKey: true, deltaY: 1, deltaMode: 2 }); h.draw(); expect(h.view).toEqual([0, 100]);
  } finally { h.close(); }
});
it("handles cumulative WebKit pinch scale across frames without double-applying wheel events", () => {
  const h = harness();
  try {
    expect(h.gesture("gesturestart", 1).defaultPrevented).toBe(true);
    h.gesture("gesturechange", 2); h.wheel({ ctrlKey: true }); h.draw(); expect(h.view).toEqual([25, 45]);
    h.gesture("gesturechange", 4); h.draw(); expect(h.view).toEqual([27.5, 37.5]);
    h.gesture("gestureend", 4); expect(h.binding.isInteracting()).toBe(false);
    h.wheel(); h.draw(); expect(h.view[1] - h.view[0]).toBeLessThan(10);
  } finally { h.close(); }
});
it("leaves controls alone, blocks navigation during pointer gestures and cancels obsolete work", () => {
  const h = harness();
  try {
    const input = document.createElement("input"); h.element.append(input);
    expect(h.wheel({}, input).defaultPrevented).toBe(false);
    h.wheel(); h.element.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    h.draw(); expect(h.write).not.toHaveBeenCalled();
    expect(h.wheel().defaultPrevented).toBe(false);
    window.dispatchEvent(new Event("pointerup")); h.wheel(); h.binding.cancel(); h.draw();
    expect(h.write).not.toHaveBeenCalled();
    h.wheel(); h.block(); h.draw(); expect(h.write).not.toHaveBeenCalled();
  } finally { h.close(); }
});
it("cleans up scheduled work, listeners and pinch state on disposal or window blur", () => {
  const h = harness();
  h.wheel(); window.dispatchEvent(new Event("blur")); h.draw(); expect(h.write).not.toHaveBeenCalled();
  h.wheel(); h.close(); h.draw(); expect(h.write).not.toHaveBeenCalled();
  expect(h.wheel().defaultPrevented).toBe(false);
});

it("keeps precision touchpad vertical scrolling available in direct wheel mode", () => {
  const h = harness();
  try {
    for (const deltaY of [2.5, 8, 19.25, 100, 120, 7, 1.25]) {
      expect(h.wheel({ deltaY, deltaMode: 0 }).defaultPrevented).toBe(false);
      h.draw();
    }
    expect(h.view).toEqual([20, 60]);
  } finally { h.close(); }
});

it("supports direct detents and accelerated mouse input while keeping pinch-only mode separate", () => {
  const h = harness();
  try {
    expect(h.wheel({ deltaY: 3, deltaMode: 1 }).defaultPrevented).toBe(true); h.draw();
    const event = new WheelEvent("wheel", { deltaY: -17, bubbles: true, cancelable: true });
    Object.defineProperty(event, "wheelDeltaY", { value: 120 });
    h.element.dispatchEvent(event); expect(event.defaultPrevented).toBe(true);
  } finally { h.close(); }
  const pinch = harness("pinch");
  try {
    expect(pinch.wheel().defaultPrevented).toBe(false);
    expect(pinch.wheel({ metaKey: true }).defaultPrevented).toBe(false);
    expect(pinch.wheel({ ctrlKey: true, deltaY: -2.5 }).defaultPrevented).toBe(true);
    pinch.draw(); expect(pinch.view[1] - pinch.view[0]).toBeLessThan(40);
  } finally { pinch.close(); }
});

it("trusts precision wheel metadata even when the first touchpad movement is a large integer", () => {
  const h = harness();
  try {
    for (const deltaY of [120, 100, 240]) {
      const event = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
      Object.defineProperty(event, "wheelDeltaY", { value: -3 * deltaY });
      h.element.dispatchEvent(event); expect(event.defaultPrevented).toBe(false);
    }
    h.draw(); expect(h.view).toEqual([20, 60]);
  } finally { h.close(); }
});
