import { expect, it, vi } from "vitest";
import { ListeningSession } from "./listening-session";
import type { PlaybackMix } from "../../lib/contracts";
it("restores the actual successful value after a newer setting fails, including stale acknowledgments", async () => {
  let release: () => void = () => {};
  let applied: PlaybackMix | undefined;
  const configurePlayback = vi.fn(async (v: PlaybackMix) => {
    if (v.muted) throw new Error("device unavailable");
    else if (v.gainDb === -6) await new Promise<void>((r) => (release = r));
  });
  const s = new ListeningSession({ configurePlayback }, (v) => (applied = v));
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
