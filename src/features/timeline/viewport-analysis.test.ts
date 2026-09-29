import { afterEach, expect, it, vi } from "vitest";
import { ViewportAnalysis } from "./viewport-analysis";
import type { AudioSnapshot, Analysis } from "../../lib/contracts";
const audio: AudioSnapshot = {
  duration: 8,
  sampleRate: 16000,
  channels: 1,
  frameCount: 128000,
  peaks: [[-1, 1]],
};
afterEach(() => vi.useRealTimers());
it("shows the opening overview without IPC and reuses exact viewport analyses", async () => {
  vi.useFakeTimers();
  const result: Analysis = {
    start: 1,
    end: 2,
    peaks: [[-0.5, 0.5]],
    spectrum: null,
  };
  const analyze = vi.fn(async () => result),
    receive = vi.fn();
  const module = new ViewportAnalysis({ analyze }, "a", audio);
  module.request({ view: [0, 8], spectral: false, fftSize: 4096 }, receive);
  expect(receive).toHaveBeenCalledWith(
    expect.objectContaining({ peaks: audio.peaks }),
  );
  expect(analyze).not.toHaveBeenCalled();
  module.request({ view: [1, 2], spectral: false, fftSize: 4096 }, receive);
  await vi.advanceTimersByTimeAsync(160);
  module.request({ view: [1, 2], spectral: false, fftSize: 4096 }, receive);
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(receive).toHaveBeenLastCalledWith(result);
  module.dispose();
});
it("starts the first view immediately, coalesces subsequent movement and suppresses disposed replies", async () => {
  vi.useFakeTimers();
  let finish!: (value: Analysis) => void;
  const analyze = vi.fn(
      () =>
        new Promise<Analysis>((resolve) => {
          finish = resolve;
        }),
    ),
    receive = vi.fn();
  const module = new ViewportAnalysis({ analyze }, "a", audio);
  for (let i = 0; i < 100; i++)
    module.request(
      { view: [i / 100, 2], spectral: true, fftSize: 4096 },
      receive,
    );
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(analyze).toHaveBeenCalledWith("a", 0, 2, 1024, true, 4096, 1);
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenCalledTimes(1);
  module.dispose();
  finish({ start: 0.99, end: 2, peaks: [], spectrum: null });
  await vi.advanceTimersByTimeAsync(1);
  expect(receive).not.toHaveBeenCalled();
});
it("keeps ten thousand viewport changes bounded while an analysis is still running", async () => {
  vi.useFakeTimers();
  const finishes: ((v: Analysis) => void)[] = [];
  const analyze = vi.fn(
    () => new Promise<Analysis>((resolve) => finishes.push(resolve)),
  );
  const receive = vi.fn();
  const cancelAnalysis = vi.fn(async () => {});
  const module = new ViewportAnalysis({ analyze, cancelAnalysis }, "stress", audio);
  module.request({ view: [0, 2], spectral: true, fftSize: 4096 }, receive);
  await vi.advanceTimersByTimeAsync(160);
  for (let i = 0; i < 10000; i++)
    module.request(
      { view: [i / 10000, 2], spectral: true, fftSize: 4096 },
      receive,
    );
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenCalledTimes(1);
  expect(cancelAnalysis).toHaveBeenCalledTimes(1);
  finishes[0]({ start: 0, end: 2, peaks: [], spectrum: null });
  await vi.advanceTimersByTimeAsync(1);
  expect(analyze).toHaveBeenCalledTimes(2);
  expect(analyze).toHaveBeenLastCalledWith(
    "stress",
    0.9999,
    2,
    1024,
    true,
    4096,
    1,
  );
  expect(receive).not.toHaveBeenCalled();
  module.dispose();
  finishes[1]({ start: 0.9999, end: 2, peaks: [], spectrum: null });
  await vi.advanceTimersByTimeAsync(1);
  expect(receive).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("reuses a width bucket but invalidates spectra for new density and padding", async () => {
  vi.useFakeTimers();
  const analyze = vi.fn(async (): Promise<Analysis> => ({ start: 1, end: 2, peaks: [], spectrum: null }));
  const module = new ViewportAnalysis({ analyze }, "a", audio);
  const request = { view: [1, 2] as [number, number], spectral: true, fftSize: 4096, zeroPadding: 2 as const, pixels: 700 };
  module.request(request, () => {});
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenLastCalledWith("a", 1, 2, 768, true, 4096, 2);
  module.request({ ...request, pixels: 750 }, () => {});
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenCalledTimes(1);
  module.request({ ...request, pixels: 900 }, () => {});
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenLastCalledWith("a", 1, 2, 1024, true, 4096, 2);
  module.request({ ...request, zeroPadding: 1 }, () => {});
  await vi.advanceTimersByTimeAsync(160);
  expect(analyze).toHaveBeenLastCalledWith("a", 1, 2, 768, true, 4096, 1);
  expect(analyze).toHaveBeenCalledTimes(3);
  module.dispose();
});
