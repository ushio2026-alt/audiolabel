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
  gesture.begin(2, 200);
  for (let i = 0; i < 100; i++) gesture.move(2 + i / 100, 200 + i);
  expect(clock.request).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();
  frame!();
  expect(preview).toHaveBeenLastCalledWith([2, 2.99]);
  gesture.move(3, 300);
  gesture.finish(4, 400);
  expect(commit).toHaveBeenCalledExactlyOnceWith([2, 4]);
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(frame).toBeUndefined();
});
it("discards an interrupted drag and does not commit after disposal", () => {
  const preview = vi.fn(),
    commit = vi.fn();
  const clock = { request: vi.fn(() => 1), cancel: vi.fn() };
  const gesture = new SelectionGesture(preview, commit, clock);
  gesture.begin(3, 300);
  gesture.move(1, 100);
  gesture.cancel();
  gesture.finish(0, 0);
  expect(clock.cancel).toHaveBeenCalledWith(1);
  expect(commit).not.toHaveBeenCalled();
  expect(preview).toHaveBeenLastCalledWith(null);
});
it("normalizes reverse drags and starts the next click without stale endpoints", () => {
  const commit = vi.fn();
  const clock = { request: vi.fn(() => 1), cancel: vi.fn() };
  const gesture = new SelectionGesture(vi.fn(), commit, clock);
  gesture.begin(3, 300);
  gesture.finish(1, 100);
  expect(commit).toHaveBeenLastCalledWith([1, 3]);
  gesture.begin(0, 0);
  gesture.finish(0, 0);
  expect(commit).toHaveBeenLastCalledWith([0, 0]);
  expect(commit).toHaveBeenCalledTimes(2);
});

it("treats two pixels of click jitter as a point rather than a tiny selection", () => {
  const commit = vi.fn();
  const gesture = new SelectionGesture(vi.fn(), commit, { request: vi.fn(() => 1), cancel: vi.fn() });
  gesture.begin(2, 100);
  gesture.move(2.02, 102);
  gesture.finish(2.02, 102);
  expect(commit).toHaveBeenCalledExactlyOnceWith([2, 2]);
});

it("uses physical motion even when snapping changes time, and announces a real drag once", () => {
  const commit = vi.fn(), start = vi.fn();
  const gesture = new SelectionGesture(vi.fn(), commit, { request: vi.fn(() => 1), cancel: vi.fn() }, start);
  gesture.begin(2, 100);
  gesture.finish(3, 103);
  expect(commit).toHaveBeenLastCalledWith([2, 2]);
  expect(start).not.toHaveBeenCalled();
  gesture.begin(2, 100);
  gesture.move(3, 104);
  gesture.move(4, 120);
  gesture.finish(1, 90);
  expect(start).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenLastCalledWith([1, 2]);
});

it("keeps a confirmed drag after moving back and leaves cancelled clicks uncommitted", () => {
  const commit = vi.fn(), start = vi.fn();
  const gesture = new SelectionGesture(vi.fn(), commit, { request: vi.fn(() => 1), cancel: vi.fn() }, start);
  gesture.begin(2, 100);
  gesture.move(3, 110);
  gesture.finish(2.1, 101);
  expect(commit).toHaveBeenLastCalledWith([2, 2.1]);
  gesture.begin(4, 120);
  gesture.cancel();
  gesture.finish(4, 120);
  expect(commit).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
});
