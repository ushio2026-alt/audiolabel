import { client } from "../../lib/desktop";
/** One blob URL per referenced asset; last visible consumer releases its bytes. */
const resources = new Map<string, { refs: number; url?: string; ready: Promise<string> }>();
export function acquireStatusIcon(asset: string) {
  let entry = resources.get(asset);
  if (!entry) {
    const next = { refs: 0, url: undefined as string | undefined, ready: Promise.resolve("") };
    next.ready = (async () => {
      if (!client.readStatusIcon) throw new Error("动态图读取不可用");
      const bytes = await client.readStatusIcon(asset);
      if (!next.refs) return "";
      next.url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: asset.endsWith(".gif") ? "image/gif" : "video/webm" }));
      return next.url;
    })();
    resources.set(asset, next); entry = next;
  }
  entry.refs++;
  let released = false;
  return { ready: entry.ready, release: () => {
    if (released) return; released = true;
    if (--entry.refs === 0) { if (entry.url) URL.revokeObjectURL(entry.url); if (resources.get(asset) === entry) resources.delete(asset); }
  } };
}

type Sink = { canvas: HTMLCanvasElement; fit: "contain" | "cover" | "fill"; fail: () => void };
const players = new Map<string, { sinks: Set<Sink>; stop: () => void }>();
/** Visible rows of one WebM share one decoder; frames never enter React state. */
export function paintStatusVideo(asset: string, sink: Sink) {
  let player = players.get(asset);
  if (!player) {
    const sinks = new Set<Sink>();
    const resource = acquireStatusIcon(asset), video = document.createElement("video");
    video.muted = true; video.loop = true; video.playsInline = true;
    let stopped = false, frame = 0, lastTime = -1;
    const draw = () => {
      if (stopped) return;
      if (video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        for (const {canvas,fit} of sinks) {
          const ctx = canvas.getContext("2d"); if (!ctx) continue;
          const w = canvas.width, h = canvas.height;
          const scale = fit === "cover" ? Math.max(w/video.videoWidth,h/video.videoHeight) : Math.min(w/video.videoWidth,h/video.videoHeight);
          const dw = fit === "fill" ? w : video.videoWidth*scale, dh = fit === "fill" ? h : video.videoHeight*scale;
          ctx.clearRect(0,0,w,h); ctx.drawImage(video,(w-dw)/2,(h-dh)/2,dw,dh);
        }
      }
      frame = requestAnimationFrame(draw);
    };
    const fail = () => { for (const sink of sinks) sink.fail(); };
    video.addEventListener("error", fail);
    resource.ready.then(async url => {
      if (stopped || !url) return;
      video.src = url;
      try { await video.play(); if (!stopped) draw(); } catch { if (!stopped) fail(); }
    }).catch(() => { if (!stopped) fail(); });
    player = { sinks, stop: () => { stopped = true; cancelAnimationFrame(frame); video.removeEventListener("error", fail); video.pause(); video.removeAttribute("src"); video.load(); resource.release(); } };
    players.set(asset, player);
  }
  player.sinks.add(sink);
  return () => { player.sinks.delete(sink); if (!player.sinks.size) { player.stop(); players.delete(asset); } };
}
