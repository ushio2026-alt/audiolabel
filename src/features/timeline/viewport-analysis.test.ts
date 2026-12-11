import { afterEach, expect, it, vi } from "vitest";
import { OpeningSpectrum, ViewportAnalysis } from "./viewport-analysis";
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

it("dispatches viewport changes without an extra wait when configured delay is zero", async () => {
  vi.useFakeTimers();
  const analyze = vi.fn(async (): Promise<Analysis> => ({ start: 1, end: 2, peaks: [], spectrum: null }));
  const module = new ViewportAnalysis({ analyze }, "delay", audio);
  const request = { view: [1, 2] as [number, number], spectral: true, fftSize: 4096, debounceMs: 0 };
  module.request(request, () => {});
  await vi.advanceTimersByTimeAsync(0);
  module.request({ ...request, view: [2, 3] }, () => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(analyze).toHaveBeenCalledTimes(2);
  module.dispose();
});

it.each([0, 40, 160, 500, 1000])("waits exactly the configured %ims after the last navigation event", async (debounceMs) => {
  vi.useFakeTimers();
  const analyze = vi.fn(async (): Promise<Analysis> => ({ start: 1, end: 2, peaks: [], spectrum: null }));
  const module = new ViewportAnalysis({ analyze }, "timing", audio);
  const request = { view: [1, 2] as [number, number], spectral: true, fftSize: 4096, debounceMs };
  module.request(request, () => {}); await vi.advanceTimersByTimeAsync(0);
  module.request({ ...request, view: [2, 3] }, () => {});
  await vi.advanceTimersByTimeAsync(10);
  module.request({ ...request, view: [3, 4] }, () => {});
  const before = analyze.mock.calls.length;
  if (debounceMs > 0) {
    await vi.advanceTimersByTimeAsync(debounceMs - 1);
    expect(analyze).toHaveBeenCalledTimes(before);
  }
  await vi.advanceTimersByTimeAsync(debounceMs > 0 ? 1 : 0);
  expect(analyze).toHaveBeenCalledTimes(before + 1);
  expect(analyze).toHaveBeenLastCalledWith("timing", 3, 4, 1024, true, 4096, 1);
  module.dispose();
});

it("waits for delayed native cancellation before starting the next file's analysis", async () => {
  vi.useFakeTimers();
  let finish!: (result: Analysis) => void, cancelled!: () => void;
  const first = new ViewportAnalysis({ analyze: () => new Promise(resolve => { finish = resolve; }),
    cancelAnalysis: () => new Promise(resolve => { cancelled = resolve; }) }, "old", audio);
  first.request({ view: [1, 2], spectral: true, fftSize: 4096 }, () => {});
  first.dispose();
  const result: Analysis = { start: 2, end: 3, peaks: [], spectrum: null };
  const analyze = vi.fn(async () => result), receive = vi.fn();
  const second = new ViewportAnalysis({ analyze }, "new", audio);
  second.request({ view: [2, 3], spectral: true, fftSize: 4096 }, receive);
  finish(result); await vi.advanceTimersByTimeAsync(0);
  expect(analyze).not.toHaveBeenCalled();
  cancelled(); await vi.advanceTimersByTimeAsync(0);
  expect(analyze).toHaveBeenCalledTimes(1); expect(receive).toHaveBeenCalledWith(result);
  second.dispose();
});

it("immediately reuses a covering spectrum at sufficient density without another IPC", async () => {
  vi.useFakeTimers();
  const result: Analysis = { start: 0, end: 8, peaks: Array.from({length:2048},()=>[-1,1]), spectrum: {
    columns:2048, bins:3, fftSize:4096, windowSize:4096, zeroPadding:1, firstCenter:0, frameStep:8/2045, floorDb:-160, ceilingDb:0,
    magnitudes:new Uint8Array(6144), sampledOverview:true,
  }};
  const analyze=vi.fn(async()=>result), receive=vi.fn();
  const module=new ViewportAnalysis({analyze},"covered",audio);
  module.request({view:[0,8],spectral:true,fftSize:4096,pixels:2048},receive);
  await vi.advanceTimersByTimeAsync(0);receive.mockClear();
  module.request({view:[2,6],spectral:true,fftSize:4096,pixels:512,debounceMs:1000},receive);
  expect(receive).toHaveBeenCalledWith(result);
  await vi.advanceTimersByTimeAsync(1000);expect(analyze).toHaveBeenCalledTimes(1);
  module.dispose();
});

it("previews a loaded overview during refinement and keeps it across narrow views", async () => {
  vi.useFakeTimers();
  const analyze = vi.fn(async (_id: string, start: number, end: number): Promise<Analysis> => ({
    start, end, peaks: Array.from({ length: 128 }, () => [-1, 1]), spectrum: null,
    channelAnalyses: Array.from({ length: 4 }, () => ({ start, end,
      peaks: Array.from({ length: 128 }, () => [-1, 1]), spectrum: {
        columns: 128, bins: 3, fftSize: 4096, firstCenter: start, frameStep: (end - start) / 125,
        floorDb: -160, ceilingDb: 0, magnitudes: new Uint8Array(384), sampledOverview: true,
      },
    })),
  }));
  const module = new ViewportAnalysis({ analyze }, "preview", { ...audio, channels: 4 });
  const request = { view: [0, 8] as [number, number], spectral: true, fftSize: 4096, pixels: 128, debounceMs: 100 };
  const receive = vi.fn();
  module.request(request, receive); await vi.advanceTimersByTimeAsync(0);
  const overview = receive.mock.calls[0][0];
  const narrow = { ...request, view: [2, 3] as [number, number] };
  expect(module.preview(narrow)).toBe(overview);
  receive.mockClear(); module.request(narrow, receive);
  expect(receive).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(99); expect(analyze).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(analyze).toHaveBeenCalledTimes(2);
  expect(module.preview(narrow)).toBe(receive.mock.calls[0][0]);
  for (let start = 3; start < 7; start++) {
    module.request({ ...request, view: [start, start + 1] }, () => {});
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(module.preview({ ...request, view: [0, 1] })).toBe(overview);
  expect(module.preview({ ...request, fftSize: 2048 })).toBeUndefined();
  expect(module.preview({ ...request, zeroPadding: 2 })).toBeUndefined();
  expect(module.preview({ ...request, view: [0, 9] })).toBeUndefined();
  module.dispose(); expect(module.preview(request)).toBeUndefined();
});

it.each([true, false])("reuses the opening spectrum across timeline replacement (already resolved=%s)", async resolved => {
  vi.useFakeTimers();
  let finish!: (value: Analysis) => void;
  const result: Analysis = { start: 0, end: 8, peaks: [], spectrum: null };
  const analyze = vi.fn(() => new Promise<Analysis>(resolve => { finish = resolve; }));
  const opening = new OpeningSpectrum({ analyze });
  const old = opening.forFile("a", audio);
  const layout = { pixels: 700, fftSize: 1024, zeroPadding: 2 };
  const detach = opening.attach(old, layout);
  const nextAudio = { ...audio };
  opening.prepare("b", nextAudio);
  expect(analyze).toHaveBeenCalledWith("b", 0, 8, 768, true, 1024, 2);
  old.dispose();
  detach();
  if (resolved) { finish(result); await vi.advanceTimersByTimeAsync(0); }

  const next = opening.forFile("b", nextAudio);
  opening.attach(next, layout);
  const receive = vi.fn();
  next.request({ ...layout, pixels: 735, spectral: true, view: [0, 8] }, receive);
  if (!resolved) { finish(result); await vi.advanceTimersByTimeAsync(0); }
  expect(receive).toHaveBeenCalledExactlyOnceWith(result);
  expect(analyze).toHaveBeenCalledTimes(1);
  next.dispose();
  opening.dispose();
});

it("uses the newly measured density if the opening layout changes and skips waveform-only openings", async () => {
  vi.useFakeTimers();
  const done: ((value: Analysis) => void)[] = [];
  const analyze = vi.fn(() => new Promise<Analysis>(resolve => done.push(resolve)));
  const opening = new OpeningSpectrum({ analyze });
  const old = opening.forFile("a", audio);
  opening.attach(old);
  opening.prepare("b", audio);
  expect(analyze).not.toHaveBeenCalled();
  opening.attach(old, { pixels: 512, fftSize: 1024 });
  opening.prepare("b", audio);
  const next = opening.forFile("b", audio);
  expect(opening.forFile("b", { ...audio })).not.toBe(next);
  expect(opening.forFile("a", audio)).not.toBe(next);
  const receive = vi.fn();
  const result: Analysis = { start: 1, end: 2, peaks: [], spectrum: null };
  next.request({ view: [1, 2], spectral: true, fftSize: 2048, pixels: 1024, debounceMs: 1000 }, receive);
  done[0]({ ...result, start: 0, end: 8 });
  await vi.advanceTimersByTimeAsync(0);
  expect(analyze).toHaveBeenCalledTimes(2);
  expect(analyze).toHaveBeenLastCalledWith("b", 1, 2, 1024, true, 2048, 1);
  expect(receive).not.toHaveBeenCalled();
  done[1](result);
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenCalledExactlyOnceWith(result);
  old.dispose();
  opening.dispose();
});

it("discards an unmounted opening when the user switches again", async () => {
  vi.useFakeTimers();
  const done: ((value: Analysis) => void)[] = [];
  const analyze = vi.fn(() => new Promise<Analysis>(resolve => done.push(resolve)));
  const cancelAnalysis = vi.fn(async () => {});
  const opening = new OpeningSpectrum({ analyze, cancelAnalysis });
  const old = opening.forFile("a", audio);
  const layout = { pixels: 512, fftSize: 1024 };
  opening.attach(old, layout);
  opening.prepare("b", audio);
  opening.prepare("c", audio);
  const latest = opening.forFile("c", audio);
  opening.attach(latest, layout);
  const receive = vi.fn();
  latest.request({ ...layout, spectral: true, view: [0, 8] }, receive);
  old.dispose();
  expect(cancelAnalysis).toHaveBeenCalledTimes(1);
  const result: Analysis = { start: 0, end: 8, peaks: [], spectrum: null };
  done[0](result);
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).not.toHaveBeenCalled();
  expect(analyze).toHaveBeenLastCalledWith("c", 0, 8, 512, true, 1024, 1);
  done[1](result);
  await vi.advanceTimersByTimeAsync(0);
  expect(receive).toHaveBeenCalledExactlyOnceWith(result);
  latest.dispose();
  opening.dispose();
});
