import { describe, expect, it } from "vitest";
import {
  constrainView,
  fractionAt,
  LatestRequest,
  timeAt,
  zoomView,
} from "./model";
describe("viewport contract", () => {
  it("bounds short/long audio and preserves a shared coordinate system", () => {
    expect(constrainView(-2, 1, 10)).toEqual([0, 3]);
    expect(constrainView(8, 15, 10)).toEqual([3, 10]);
    expect(constrainView(0, 1, 0.001)).toEqual([0, 0.001]);
    const view = zoomView([3000, 4000], 0.5, 7200);
    expect(view).toEqual([3250, 3750]);
    expect(timeAt(fractionAt(3500, view), view)).toBe(3500);
  });
  it("only runs one operation at a time and publishes the latest result", async () => {
    const finishes: ((value: number) => void)[] = [];
    const calls: number[] = [];
    const received: (number | Error)[] = [];
    const queue = new LatestRequest<number, number>((value) => {
      calls.push(value);
      return new Promise((resolve) => finishes.push(resolve));
    });
    queue.request(1, (value) => received.push(value));
    queue.request(2, (value) => received.push(value));
    queue.request(3, (value) => received.push(value));
    expect(calls).toEqual([1]);
    finishes[0](1);
    await Promise.resolve();
    expect(calls).toEqual([1, 3]);
    expect(received).toEqual([]);
    finishes[1](3);
    await Promise.resolve();
    expect(received).toEqual([3]);
    queue.request(4, (value) => received.push(value));
    queue.cancel();
    finishes[2](4);
    await Promise.resolve();
    expect(received).toEqual([3]);
  });
});
