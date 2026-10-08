import type { DesktopClient } from "../../lib/contracts";
import { errorText } from "../../lib/desktop";
import type { FileStatusIcons, IconFit, AnimatedStatusIcon } from "../workbench/FileStatusIcon";
import type { FileStatus } from "../workbench/file-status";
import { exportIcon, exportPoster, loadIconMedia, type Crop, type IconMedia } from "./status-icon-media";

type Icon = NonNullable<FileStatusIcons[FileStatus]>;
type Failure = { code: string; message: string };
export type StatusIconOutcome = { ok: true } | { ok: false; reason: "cancelled" | "busy" } | { ok: false; reason: "error"; error: Failure };
type Snapshot = { media?: IconMedia; fit: IconFit; busy: boolean; error?: Failure };
type MediaAdapter = {
  load: typeof loadIconMedia;
  crop: typeof exportIcon;
  poster: typeof exportPoster;
};
const browserMedia: MediaAdapter = { load: loadIconMedia, crop: exportIcon, poster: exportPoster };

/** One editing use case owns decoder lifetime, stale requests, import ordering and
 * publication. The view only edits crop/fit and renders the current snapshot. */
export class StatusIconSession {
  private state: Snapshot = { fit: "contain", busy: false };
  private request?: AbortController;
  private listeners = new Set<() => void>();
  constructor(
    private readonly client: Pick<DesktopClient, "readStatusIcon" | "importStatusIcon">,
    private readonly media: MediaAdapter = browserMedia,
  ) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(next: Snapshot) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
  private start() {
    this.request?.abort();
    const controller = new AbortController();
    this.request = controller;
    this.update({ ...this.state, busy: true, error: undefined });
    return controller;
  }
  private current(controller: AbortController) {
    return this.request === controller && !controller.signal.aborted;
  }
  private failed(error: unknown, controller: AbortController): StatusIconOutcome {
    if (!this.current(controller)) return { ok: false, reason: "cancelled" };
    const failure = {
      code: error && typeof error === "object" && "code" in error ? String(error.code) : "StatusIconFailed",
      message: errorText(error),
    };
    this.request = undefined;
    this.update({ ...this.state, busy: false, error: failure });
    return { ok: false, reason: "error", error: failure };
  }
  private async replace(file: () => Promise<File>, fit: IconFit): Promise<StatusIconOutcome> {
    const controller = this.start();
    try {
      const input = await file();
      controller.signal.throwIfAborted();
      const next = await this.media.load(input, controller.signal);
      if (!this.current(controller)) {
        next.dispose();
        return { ok: false, reason: "cancelled" };
      }
      this.state.media?.dispose();
      this.request = undefined;
      this.update({ media: next, fit, busy: false });
      return { ok: true };
    } catch (error) { return this.failed(error, controller); }
  }
  load(file: File): Promise<StatusIconOutcome> {
    return this.replace(async () => file, "contain");
  }
  edit(icon: AnimatedStatusIcon): Promise<StatusIconOutcome> {
    return this.replace(async () => {
      if (!this.client.readStatusIcon) throw new Error("动态图读取不可用");
      const bytes = await this.client.readStatusIcon(icon.asset);
      return new File([Uint8Array.from(bytes)], icon.asset);
    }, icon.fit);
  }
  async apply(crop: Crop, fit: IconFit, publish: (icon: Icon) => void): Promise<StatusIconOutcome> {
    if (this.state.busy) return { ok: false, reason: "busy" };
    const media = this.state.media;
    if (!media) return { ok: false, reason: "cancelled" };
    const controller = this.start();
    try {
      let icon: Icon;
      if (media.animated) {
        if (!this.client.importStatusIcon) throw new Error("动态图导入不可用。");
        const poster = this.media.poster(media, fit);
        const bytes = await media.file.arrayBuffer();
        controller.signal.throwIfAborted();
        const asset = await this.client.importStatusIcon(new Uint8Array(bytes));
        icon = { asset, fit, poster };
      } else icon = this.media.crop(media, crop);
      if (!this.current(controller)) return { ok: false, reason: "cancelled" };
      publish(icon);
      this.close();
      return { ok: true };
    } catch (error) { return this.failed(error, controller); }
  }
  close = () => {
    this.request?.abort();
    this.request = undefined;
    this.state.media?.dispose();
    this.update({ fit: "contain", busy: false });
  };
  dispose = () => { this.close(); };
}
