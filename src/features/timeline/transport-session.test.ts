import { afterEach, expect, it, vi } from "vitest";
import { TransportSession } from "./transport-session";
const setup = () => {
  vi.useFakeTimers();
  const client = {
    play: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    playback: vi.fn(async () => ({
      playing: true,
      position: 3,
      error: null,
      outputChannels: 2,
      channelPeaks: [0.5, 0.25] as [number, number],
      channelRms: [0.35, 0.17] as [number, number],
    })),
  };
  return { client, session: new TransportSession(client, "a", 10) };
};
afterEach(() => vi.useRealTimers());
it("Space-style toggle returns to the actual audition origin; pause retains current position", async () => {
  const { client, session: s } = setup();
  s.seek(2);
  await s.toggle([0, 0]);
  await vi.advanceTimersByTimeAsync(60);
  expect(s.getSnapshot().position).toBe(3);
  expect(s.getSnapshot().meter.peaks).toEqual([0.5, 0.25]);
  await s.toggle([0, 0]);
  expect(s.getSnapshot().position).toBe(2);
  await s.toggle([0, 0]);
  expect(client.play).toHaveBeenLastCalledWith("a", 2, 10);
  await vi.advanceTimersByTimeAsync(60);
  await s.stop(false);
  expect(s.getSnapshot().position).toBe(3);
  await s.play([0, 0]);
  expect(client.play).toHaveBeenLastCalledWith("a", 3, 10);
  s.dispose();
});
it("uses a selection's actual start and rejects late polling after seek or disposal", async () => {
  const { client, session: s } = setup();
  let resolve!: (v: Awaited<ReturnType<typeof client.playback>>) => void;
  client.playback.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await s.play([4, 6]);
  expect(client.play).toHaveBeenLastCalledWith("a", 4, 6);
  await vi.advanceTimersByTimeAsync(60);
  s.seek(7);
  resolve({
    playing: true,
    position: 5,
    error: null,
    outputChannels: 2,
    channelPeaks: [1, 1],
    channelRms: [1, 1],
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(s.getSnapshot()).toMatchObject({
    position: 7,
    playing: false,
    meter: { peaks: [0, 0] },
  });
  s.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
it("serializes stop behind a pending start and leaves no ghost playback", async () => {
  const { client, session: s } = setup();
  let ready!: () => void;
  client.play.mockImplementationOnce(
    () =>
      new Promise((r) => {
        ready = r;
      }),
  );
  const starting = s.toggle([0, 0]);
  await Promise.resolve();
  const stopping = s.toggle([0, 0]);
  expect(client.stop).not.toHaveBeenCalled();
  ready();
  await starting;
  await stopping;
  expect(client.stop).toHaveBeenCalledOnce();
  expect(s.getSnapshot()).toMatchObject({
    playing: false,
    starting: false,
    position: 0,
  });
  expect(vi.getTimerCount()).toBe(0);
  s.dispose();
});
it("surfaces device failures without advancing the origin", async () => {
  const { client, session: s } = setup();
  client.play.mockRejectedValueOnce(new Error("device unavailable"));
  s.seek(2);
  await s.play([0, 0]);
  expect(s.getSnapshot()).toMatchObject({
    position: 2,
    starting: false,
    playing: false,
    error: "device unavailable",
  });
  s.dispose();
});

it("shows the final meter frame even when a short sound ends before the first poll", async () => {
  const { client, session: s } = setup();
  client.playback.mockResolvedValueOnce({
    playing: false,
    position: 0.02,
    error: null,
    outputChannels: 2,
    channelPeaks: [0.5, 0.25],
    channelRms: [0.35, 0.17],
  });
  await s.play([0, 0.02]);
  await vi.advanceTimersByTimeAsync(60);
  expect(s.getSnapshot()).toMatchObject({
    playing: false,
    position: 0,
    meter: { peaks: [0.5, 0.25] },
  });
  await vi.advanceTimersByTimeAsync(150);
  expect(s.getSnapshot().meter.peaks).toEqual([0, 0]);
  s.dispose();
});
it("can reactivate after effect cleanup without reviving old polling", async () => {
  const { client, session: s } = setup();
  s.dispose();
  s.activate();
  await s.play([0, 0]);
  expect(client.play).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60);
  expect(s.getSnapshot().position).toBe(3);
  s.dispose();
});

it("finishes old-file cleanup before starting a replacement session on the same device", async () => {
  const { client, session: old } = setup();
  let ready!: () => void;
  client.play.mockImplementationOnce(
    () =>
      new Promise((r) => {
        ready = r;
      }),
  );
  const starting = old.play([0, 0]);
  await Promise.resolve();
  old.dispose();
  const next = new TransportSession(client, "b", 10);
  const replacing = next.play([0, 0]);
  expect(client.play).toHaveBeenCalledOnce();
  ready();
  await starting;
  await replacing;
  expect(client.stop.mock.invocationCallOrder[0]).toBeLessThan(
    client.play.mock.invocationCallOrder[1],
  );
  expect(client.play).toHaveBeenLastCalledWith("b", 0, 10);
  expect(next.getSnapshot().playing).toBe(true);
  next.dispose();
});

it("keeps selected source channels when starting playback", async () => {
  const client = {
    play: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    playback: vi.fn(async () => ({ playing: true, position: 0, error: null })),
  };
  const session = new TransportSession(client, "eight", 8);
  await session.play([1, 2], [2, 3, 4]);
  expect(client.play).toHaveBeenCalledWith("eight", 1, 2, [2, 3, 4]);
  session.dispose();
});
