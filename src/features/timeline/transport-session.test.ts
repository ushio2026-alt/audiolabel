import type { Range } from "./model";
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
  s.pauseOnSelectionChange = true;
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
    position: 0.02,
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

it("can opt into pausing on selection changes without automatically restarting", async () => {
  const { client, session: s } = setup();
  s.pauseOnSelectionChange = true;
  await s.play([2, 4]);
  s.beginSelection();
  await vi.advanceTimersByTimeAsync(0);
  s.select([6, 8], [0]);
  expect(s.getSnapshot()).toMatchObject({ playing: false, position: 6 });
  expect(client.stop).toHaveBeenCalledOnce();
  expect(client.play).toHaveBeenCalledTimes(1);
  await s.play([6, 8], [0]);
  expect(client.play).toHaveBeenLastCalledWith("a", 6, 8, [0]);
  s.dispose();
});

it("auditions either boundary from its exact clipped start, preserving the caller's selection", async () => {
  const { client, session: s } = setup();
  const selection: [number, number] = [0.1, 9.9];
  s.seek(5);
  await s.audition(selection, "start", 0.25, [1]);
  expect(client.play).toHaveBeenLastCalledWith("a", 0, 0.35, [1]);
  await s.audition(selection, "end", 0.25, [1]);
  expect(client.play).toHaveBeenLastCalledWith("a", 9.65, 10, [1]);
  expect(selection).toEqual([0.1, 9.9]);
  s.dispose();
});
it("a stop or disposal during pending boundary audition prevents late playback", async () => {
  const { client, session: s } = setup();
  let done!: () => void;
  client.stop.mockImplementationOnce(() => new Promise<void>(resolve => { done = resolve; }));
  const audition = s.audition([2, 4], "start", 0.25);
  await Promise.resolve();
  const stopping = s.stop();
  done();
  await Promise.all([audition, stopping]);
  expect(client.play).not.toHaveBeenCalled();
  s.dispose();
});
it("loops only the boundary window and ignores empty selections", async () => {
  const { client, session: s } = setup();
  await s.audition([2, 2], "start", 0.25);
  expect(client.play).not.toHaveBeenCalled();
  s.loop = true;
  client.playback.mockResolvedValue({ playing: false, position: 2.25, error: null, outputChannels: 2, channelPeaks: [0, 0], channelRms: [0, 0] });
  await s.audition([2, 4], "start", 0.25);
  await vi.advanceTimersByTimeAsync(60);
  expect(client.play).toHaveBeenLastCalledWith("a", 1.75, 2.25, undefined);
  s.dispose();
});

it.each([true, false])("queues a new range without interrupting playback, then uses it after stop(rewind=%s)", async (rewind) => {
  const { client, session: s } = setup();
  await s.play([1, 5], [0]);
  s.select([6, 8], [1]);
  await vi.advanceTimersByTimeAsync(60);
  expect(client.stop).not.toHaveBeenCalled();
  expect(client.play).toHaveBeenCalledTimes(1);
  expect(s.getSnapshot()).toMatchObject({ playing: true, position: 3, nextPosition: 6 });
  await s.stop(rewind);
  expect(s.getSnapshot().position).toBe(6);
  await s.play([6, 8], [1]);
  expect(client.play).toHaveBeenLastCalledWith("a", 6, 8, [1]);
  s.dispose();
});
it("keeps loop bounds fixed and uses the latest queued click only after stopping", async () => {
  const { client, session: s } = setup();
  s.loop = true;
  await s.play([1, 5]);
  s.seek(6);
  s.seek(7);
  client.playback.mockResolvedValueOnce({ playing: false, position: 5, error: null, outputChannels: 2, channelPeaks: [0, 0], channelRms: [0, 0] });
  await vi.advanceTimersByTimeAsync(60);
  expect(client.play).toHaveBeenLastCalledWith("a", 1, 5, undefined);
  await s.stop();
  await s.play([1, 5]);
  expect(client.play).toHaveBeenLastCalledWith("a", 7, 10);
  s.dispose();
});
it("uses a selection queued during startup after natural completion", async () => {
  const { client, session: s } = setup();
  let ready!: () => void;
  client.play.mockImplementationOnce(() => new Promise<void>(resolve => { ready = resolve; }));
  const pending = s.play([1, 5]);
  await Promise.resolve();
  s.select([2, 4]);
  ready(); await pending;
  client.playback.mockResolvedValueOnce({ playing: false, position: 5, error: null, outputChannels: 2, channelPeaks: [0, 0], channelRms: [0, 0] });
  await vi.advanceTimersByTimeAsync(60);
  expect(s.getSnapshot()).toMatchObject({ playing: false, position: 2 });
  await s.play([2, 4]);
  expect(client.play).toHaveBeenLastCalledWith("a", 2, 4);
  s.dispose();
});
it("only queues the latest selection during startup and stopping prevents late playback", async () => {
  const { client, session: s } = setup();
  let ready!: () => void;
  client.play.mockImplementationOnce(() => new Promise<void>(r => { ready = r; }));
  const pending = s.play([1, 5]);
  await Promise.resolve();
  s.select([4, 6]); s.seek(7);
  const stopped = s.stop(false);
  ready(); await Promise.all([pending, stopped]);
  expect(s.getSnapshot()).toMatchObject({ playing: false, starting: false, position: 7 });
  expect(client.play).toHaveBeenCalledTimes(1);
  await s.play([4, 6]);
  expect(client.play).toHaveBeenLastCalledWith("a", 7, 10);
  s.dispose();
});
it("ignores invalid positions and restarts from zero when a queued cursor is at EOF", async () => {
  const { client, session: s } = setup();
  await s.play([1, 5]);
  s.seek(NaN); s.select([Infinity, 4]);
  expect(s.getSnapshot().nextPosition).toBeNull();
  s.seek(100);
  await s.stop(); await s.play([0, 0]);
  expect(client.play).toHaveBeenLastCalledWith("a", 0, 10);
  s.dispose();
});

it("does not interpret an explicit empty selection as all channels, including pending auditions", async () => {
  const { client, session } = setup();
  session.select([2, 4], []);
  session.seek(1);
  await session.play([0, 0], [0, 1]);
  expect(client.play).not.toHaveBeenCalled();
  expect(session.getSnapshot().playing).toBe(false);
  expect(session.getSnapshot().error).toContain("选择一个通道");
  session.select([2, 4], [1]);
  await session.play([2, 4], [1]);
  expect(client.play).toHaveBeenLastCalledWith("a", 2, 4, [1]);
  session.dispose();
});

it("keeps the selection and channels when seeking during playback, including at its exclusive end", async () => {
  const { client, session } = setup();
  const range: Range = [2, 5];
  session.select(range, [1]);
  await session.play(range);
  session.seek(3, range);
  expect(session.getSnapshot().nextPosition).toBe(3);
  await session.stop();
  await session.play(range);
  expect(client.play).toHaveBeenLastCalledWith("a", 3, 5, [1]);
  session.seek(5, range);
  await session.stop();
  expect(session.getSnapshot().position).toBe(5);
  await session.play(range);
  expect(client.play).toHaveBeenLastCalledWith("a", 2, 5, [1]);
  session.dispose();
});

it("bounds device progress and parks at the exact selection end on natural completion", async () => {
  const { client, session } = setup();
  const frame = { ...(await client.playback()), position: 5.601 };
  client.playback.mockResolvedValueOnce(frame).mockResolvedValueOnce({ ...frame, playing: false });
  await session.play([2, 5.6]);
  await vi.advanceTimersByTimeAsync(60);
  expect.soft(session.getSnapshot()).toMatchObject({ playing: true, position: 5.6 });
  await vi.advanceTimersByTimeAsync(60);
  expect(session.getSnapshot()).toMatchObject({ playing: false, position: 5.6 });
  await session.play([2, 5.6]);
  expect(client.play).toHaveBeenLastCalledWith("a", 2, 5.6);
  session.dispose();
});
