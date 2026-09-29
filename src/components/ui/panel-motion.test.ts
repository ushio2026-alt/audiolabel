// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginPanelMotion, finishPanelMotion, observeSettledSize, prefersReducedMotion } from "./panel-motion";
let resize: (() => void)[];
let group: HTMLDivElement;
let child: HTMLDivElement;
let disconnect: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  resize = []; disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize.push(callback); }
    observe() {} disconnect = disconnect;
  });
  group = document.createElement("div"); child = document.createElement("div");
  group.append(child); document.body.append(group);
});
afterEach(() => {
  finishPanelMotion(group); group.remove();
  delete document.documentElement.dataset.reducedMotion;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});
it("coalesces animated resize notifications and commits the final dimensions once", () => {
  const measure = vi.fn(); const stop = observeSettledSize([child], measure);
  expect(measure).toHaveBeenCalledTimes(1);
  beginPanelMotion(group, () => {});
  for (let frame = 0; frame < 15; frame++) resize[0]();
  expect(measure).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(212);
  expect(measure).toHaveBeenCalledTimes(2);
  expect(group.dataset.panelMotion).toBeUndefined();
  resize[0](); expect(measure).toHaveBeenCalledTimes(3);
  stop(); expect(disconnect).toHaveBeenCalled();
});
it("waits for overlapping panel toggles in the same group", () => {
  const measure = vi.fn(); const stop = observeSettledSize([child], measure);
  const finishLeft = beginPanelMotion(group, () => {});
  const finishRight = beginPanelMotion(group, () => {});
  finishLeft(); expect(measure).toHaveBeenCalledTimes(1);
  finishRight(); expect(measure).toHaveBeenCalledTimes(2);
  finishRight(); vi.runAllTimers(); expect(measure).toHaveBeenCalledTimes(2);
  stop();
});
it("keeps nested canvas measurements deferred until both groups settle", () => {
  const nested = document.createElement("div"); group.append(nested); nested.append(child);
  const measure = vi.fn(); const stop = observeSettledSize([child], measure);
  const outer = beginPanelMotion(group, () => {});
  const inner = beginPanelMotion(nested, () => {});
  inner(); expect(measure).toHaveBeenCalledTimes(1);
  outer(); expect(measure).toHaveBeenCalledTimes(2); stop();
});
it("hands control straight back to dragging, without a trailing timer", () => {
  const done = vi.fn(); beginPanelMotion(group, done);
  finishPanelMotion(group);
  expect(group.dataset.panelMotion).toBeUndefined();
  expect(done).toHaveBeenCalledTimes(1);
  vi.runAllTimers(); expect(done).toHaveBeenCalledTimes(1);
});
it("cancels an active animation when the app reduced-motion preference changes", async () => {
  const done = vi.fn(); beginPanelMotion(group, done);
  document.documentElement.dataset.reducedMotion = "true";
  await Promise.resolve();
  expect(prefersReducedMotion()).toBe(true);
  expect(done).toHaveBeenCalledTimes(1);
  expect(group.dataset.panelMotion).toBeUndefined();
});
it("honors system reduced motion and removes its listener on completion", () => {
  const remove = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener: remove }));
  expect(prefersReducedMotion()).toBe(true);
  const finish = beginPanelMotion(group, () => {}); finish();
  expect(remove).toHaveBeenCalledWith("change", expect.any(Function));
});
it("disconnects disposed measurements from future group completions", () => {
  const measure = vi.fn(); const stop = observeSettledSize([child], measure);
  stop(); beginPanelMotion(group, () => {}); finishPanelMotion(group);
  expect(measure).toHaveBeenCalledTimes(1);
});
