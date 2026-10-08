// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { StatusIconSession } from "./status-icon-session";
import type { IconMedia } from "./status-icon-media";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function image(animated = false): IconMedia {
  const file = new File(["fixture"], animated ? "motion.gif" : "still.png");
  Object.defineProperty(file, "arrayBuffer", { value: async () => Uint8Array.of(1, 2, 3).buffer });
  return { file, source: document.createElement("img"), width: 120, height: 80, animated, url: "blob:fixture", dispose: vi.fn() };
}
function harness(media = image()) {
  const load = vi.fn<(file: File, signal: AbortSignal) => Promise<IconMedia>>().mockResolvedValue(media);
  const crop = vi.fn(() => "cropped-png"), poster = vi.fn(() => "poster-png");
  const importStatusIcon = vi.fn<(bytes: Uint8Array) => Promise<string>>().mockResolvedValue("managed.gif");
  const readStatusIcon = vi.fn<(asset: string) => Promise<Uint8Array>>().mockResolvedValue(Uint8Array.of(1, 2, 3));
  const session = new StatusIconSession({ importStatusIcon, readStatusIcon }, { load, crop, poster });
  return { session, load, crop, poster, importStatusIcon, readStatusIcon, media };
}
const selection = { x: 60, y: 40, zoom: 1 };

it("retains the current media and fit when replacement fails, exposing a normalized failure", async () => {
  const h = harness(image(true));
  await h.session.edit({ asset: "old.gif", fit: "cover", poster: "old-poster" });
  expect(h.readStatusIcon).toHaveBeenCalledWith("old.gif");
  h.load.mockRejectedValueOnce({ code: "DecodeFailed", message: "Unreadable image" });
  expect(await h.session.load(new File(["bad"], "bad.gif"))).toEqual({ ok: false, reason: "error", error: { code: "DecodeFailed", message: "Unreadable image" } });
  expect(h.session.getSnapshot()).toMatchObject({ media: h.media, fit: "cover", busy: false });
  expect(h.media.dispose).not.toHaveBeenCalled();
  h.session.dispose();
  expect(h.media.dispose).toHaveBeenCalledOnce();
});

it("disposes late decoded media without replacing the newer selection", async () => {
  const h = harness(), old = image(), late = deferred<IconMedia>();
  h.load.mockReturnValueOnce(late.promise);
  const pending = h.session.load(old.file);
  await vi.waitFor(() => expect(h.load).toHaveBeenCalledOnce());
  await h.session.load(h.media.file);
  expect(h.load.mock.calls[0][1].aborted).toBe(true);
  late.resolve(old);
  expect(await pending).toEqual({ ok: false, reason: "cancelled" });
  expect(old.dispose).toHaveBeenCalledOnce();
  expect(h.session.getSnapshot().media).toBe(h.media);
  expect(h.media.dispose).not.toHaveBeenCalled();
  h.session.dispose();
});

it("cancels pending reads and decodes on close without reviving the editor", async () => {
  const h = harness(), bytes = deferred<Uint8Array>();
  h.readStatusIcon.mockReturnValueOnce(bytes.promise);
  const editing = h.session.edit({ asset: "old.gif", fit: "fill", poster: "poster" });
  h.session.close();
  bytes.resolve(Uint8Array.of(1));
  expect(await editing).toEqual({ ok: false, reason: "cancelled" });
  expect(h.load).not.toHaveBeenCalled();

  const late = deferred<IconMedia>();
  h.load.mockReturnValueOnce(late.promise);
  const loading = h.session.load(h.media.file);
  await vi.waitFor(() => expect(h.load).toHaveBeenCalledOnce());
  h.session.dispose();
  late.resolve(h.media);
  expect(await loading).toEqual({ ok: false, reason: "cancelled" });
  expect(h.media.dispose).toHaveBeenCalledOnce();
  expect(h.session.getSnapshot()).toEqual({ fit: "contain", busy: false });
});

it("suppresses duplicate apply and ignores an import completed after cancellation", async () => {
  const h = harness(image(true)), imported = deferred<string>(), publish = vi.fn();
  h.importStatusIcon.mockReturnValueOnce(imported.promise);
  await h.session.load(h.media.file);
  const applying = h.session.apply(selection, "cover", publish);
  expect(await h.session.apply(selection, "fill", publish)).toEqual({ ok: false, reason: "busy" });
  await vi.waitFor(() => expect(h.importStatusIcon).toHaveBeenCalledOnce());
  h.session.close();
  imported.resolve("late.gif");
  expect(await applying).toEqual({ ok: false, reason: "cancelled" });
  expect(publish).not.toHaveBeenCalled();
  expect(h.media.dispose).toHaveBeenCalledOnce();
});

it("retains failed import drafts for retry and publishes only after successful persistence", async () => {
  const h = harness(image(true)), publish = vi.fn();
  h.importStatusIcon.mockRejectedValueOnce({ message: "Disk full" });
  await h.session.load(h.media.file);
  expect(await h.session.apply(selection, "fill", publish)).toMatchObject({ ok: false, reason: "error", error: { message: "Disk full" } });
  expect(publish).not.toHaveBeenCalled();
  expect(h.session.getSnapshot().media).toBe(h.media);
  expect(h.media.dispose).not.toHaveBeenCalled();
  expect(await h.session.apply(selection, "fill", publish)).toEqual({ ok: true });
  expect(publish).toHaveBeenCalledExactlyOnceWith({ asset: "managed.gif", fit: "fill", poster: "poster-png" });
  expect(h.importStatusIcon).toHaveBeenLastCalledWith(Uint8Array.of(1, 2, 3));
  expect(h.media.dispose).toHaveBeenCalledOnce();
  expect(h.session.getSnapshot()).toEqual({ fit: "contain", busy: false });
});

it("prepares static crops without native import and releases the decoder on success", async () => {
  const h = harness(), publish = vi.fn(), changed = vi.fn();
  const unsubscribe = h.session.subscribe(changed);
  await h.session.load(h.media.file);
  expect(await h.session.apply(selection, "contain", publish)).toEqual({ ok: true });
  expect(h.crop).toHaveBeenCalledWith(h.media, selection);
  expect(publish).toHaveBeenCalledExactlyOnceWith("cropped-png");
  expect(h.importStatusIcon).not.toHaveBeenCalled();
  expect(h.media.dispose).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalled();
  unsubscribe();
});
