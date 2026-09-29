import { expect, it, vi } from "vitest";
import { SelectionGesture, type FrameClock } from "./selection-gesture";
it("previews a burst once per frame and commits the release coordinate without waiting for a frame", () => {
  let frame: (() => void) | undefined;
  const clock: FrameClock = {
    request: vi.fn((fn) => {
      frame = fn;
      return 1;
    }),
    cancel: vi.fn(() => {
      frame = undefined;
    }),
  };
  const preview = vi.fn(),
    commit = vi.fn();
  const gesture = new SelectionGesture(preview, commit, clock);
  gesture.begin(2);
  for (let i = 0; i < 100; i++) gesture.move(2 + i / 100);
  expect(clock.request).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();
  frame!();
  expect(preview).toHaveBeenLastCalledWith([2, 2.99]);
  gesture.move(3);
  gesture.finish(4);
  expect(commit).toHaveBeenCalledExactlyOnceWith([2, 4]);
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(frame).toBeUndefined();
});
it("discards an interrupted drag and does not commit after disposal", () => {
  const preview = vi.fn(),
    commit = vi.fn();
  const clock = { request: vi.fn(() => 1), cancel: vi.fn() };
  const gesture = new SelectionGesture(preview, commit, clock);
  gesture.begin(3);
  gesture.move(1);
  gesture.cancel();
  gesture.finish(0);
  expect(clock.cancel).toHaveBeenCalledWith(1);
  expect(commit).not.toHaveBeenCalled();
  expect(preview).toHaveBeenLastCalledWith(null);
});
it("normalizes reverse drags and starts the next click without stale endpoints", () => {
  const commit = vi.fn();
  const clock = { request: vi.fn(() => 1), cancel: vi.fn() };
  const gesture = new SelectionGesture(vi.fn(), commit, clock);
  gesture.begin(3);
  gesture.finish(1);
  expect(commit).toHaveBeenLastCalledWith([1, 3]);
  gesture.begin(0);
  gesture.finish(0);
  expect(commit).toHaveBeenLastCalledWith([0, 0]);
  expect(commit).toHaveBeenCalledTimes(2);
});
