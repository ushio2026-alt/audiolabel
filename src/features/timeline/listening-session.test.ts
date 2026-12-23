import { expect, it, vi } from "vitest";
import { ListeningSession } from "./listening-session";
import { TransportSession } from "./transport-session";
import type { PlaybackMix } from "../../lib/contracts";
it("restores the actual successful value after a newer setting fails, including stale acknowledgments", async () => {
  let release: () => void = () => {};
  let applied: PlaybackMix | undefined;
  const configurePlayback = vi.fn(async (v: PlaybackMix) => {
    if (v.muted) throw new Error("device unavailable");
    else if (v.gainDb === -6) await new Promise<void>((r) => (release = r));
  });
  const s = new ListeningSession({ configurePlayback, measureSelectionPeak: vi.fn() }, (v) => (applied = v));
  s.update({ gainDb: -6 });
  s.update({ muted: true });
  expect(configurePlayback).toHaveBeenCalledTimes(1);
  expect(s.getSnapshot().pending).toBe(true);
  release();
  await vi.waitFor(() => expect(s.getSnapshot().pending).toBe(false));
  expect(s.getSnapshot().value).toMatchObject({ gainDb: -6, muted: false });
  expect(applied).toMatchObject({ gainDb: -6, muted: false });
  expect(s.getSnapshot().error).toBe("device unavailable");
  s.update({ gainDb: Infinity });
  expect(configurePlayback).toHaveBeenCalledTimes(2);
  s.dispose();
});

it.each(["play", "stop"])("gates preview playback on the matching mix and native peak: %s", async mode => {
  let apply!: () => void, finishPeak!: (value: number) => void;
  const client = {
    configurePlayback: vi.fn(() => new Promise<void>(resolve => { apply = resolve; })),
    measureSelectionPeak: vi.fn(() => new Promise<number>(resolve => { finishPeak = resolve; })),
    play: vi.fn(async () => {}), stop: vi.fn(async () => {}), playback: vi.fn(),
  };
  const mix = new ListeningSession(client, () => {});
  const transport = new TransportSession(client, "audio", 8, mix);
  mix.update({ selectionOnly: true, selectionGeneration: 4, selection: [1, 2], fullScale: true });
  apply();
  await vi.waitFor(() => expect(mix.getSnapshot().pending).toBe(false));
  const measured = mix.measurePeak(4, [2, 4]);
  transport.select([2, 4]);
  const playing = transport.play([1, 2]);
  expect(client.measureSelectionPeak).toHaveBeenCalledTimes(1);
  expect(client.configurePlayback).toHaveBeenLastCalledWith(expect.objectContaining({ selection: [2, 4] }));
  if (mode === "stop") await transport.stop();
  finishPeak(0.25);
  await measured;
  expect(client.play).not.toHaveBeenCalled();
  apply();
  await playing;
  if (mode === "stop") expect(client.play).not.toHaveBeenCalled();
  else expect(client.play).toHaveBeenCalledWith("audio", 2, 4);
  transport.dispose();
  mix.dispose();
});

it("retries failed peak measurement and skips it for unprotected manual gain", async () => {
  const measureSelectionPeak = vi.fn().mockRejectedValueOnce(new Error("peak unavailable")).mockResolvedValue(0.5);
  const mix = new ListeningSession({ configurePlayback: async () => {}, measureSelectionPeak }, () => {});
  mix.update({ selectionOnly: true, selectionGeneration: 7, gainDb: 6 });
  await expect(mix.preparePlayback([1, 2])).rejects.toThrow("peak unavailable");
  await mix.preparePlayback([1, 2]);
  await mix.preparePlayback([1, 2]);
  expect(measureSelectionPeak).toHaveBeenCalledTimes(2);
  mix.update({ protectClipping: false });
  await mix.preparePlayback([2, 3]);
  expect(mix.getSnapshot().value.selection).toEqual([2, 3]);
  expect(measureSelectionPeak).toHaveBeenCalledTimes(2);
  mix.dispose();
});

it("holds the gain selection across loops and releases it on completion or failed start", async () => {
  vi.useFakeTimers();
  const client = {
    configurePlayback: vi.fn(async () => {}),
    measureSelectionPeak: vi.fn(async () => 0.25),
    play: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    playback: vi.fn(async () => ({ playing: false, position: 3, error: null })),
  };
  const mix = new ListeningSession(client, () => {});
  const transport = new TransportSession(client, "audio", 8, mix);
  try {
    mix.update({ selectionOnly: true, selectionGeneration: 1, fullScale: true });
    transport.loop = true;
    await transport.play([1, 3]);
    transport.select([4, 6]);
    await vi.advanceTimersByTimeAsync(60);
    expect(client.play).toHaveBeenCalledTimes(2);
    expect(mix.getSnapshot().playbackRange).toEqual([1, 3]);
    transport.loop = false;
    await vi.advanceTimersByTimeAsync(60);
    expect(mix.getSnapshot().playbackRange).toBeNull();
    client.play.mockRejectedValueOnce(new Error("device unavailable"));
    await transport.play([4, 6]);
    expect(transport.getSnapshot().error).toContain("device unavailable");
    expect(mix.getSnapshot().playbackRange).toBeNull();
    await transport.play([4, 6]);
    expect(mix.getSnapshot().playbackRange).toEqual([4, 6]);
    await transport.stop();
    expect(mix.getSnapshot().playbackRange).toBeNull();
  } finally {
    transport.dispose();
    mix.dispose();
    vi.useRealTimers();
  }
});
