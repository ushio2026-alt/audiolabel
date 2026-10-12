import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText } from "../../lib/desktop";
import { LatestRequest } from "../timeline/model";
import { replaceNativeAccelerators } from "../shortcuts/native-accelerators";

export type NativeMenuNode = {
  id: string;
  text: string;
  enabled: boolean;
  accelerator?: string;
  checked?: boolean;
  predefined?: "about" | "separator" | "services" | "hide" | "hideOthers" | "showAll" | "cut" | "copy" | "paste" | "selectAll";
  items?: NativeMenuNode[];
};
export type NativeMenuEvent = { owner: string; revision: number; id: string };
export type NativeMenuSnapshot = {
  nodes: NativeMenuNode[];
  actions: Map<string, () => void>;
  accelerators: string[];
};
export type NativeMenuBridge = {
  listen: (receive: (event: NativeMenuEvent) => void) => Promise<() => void | Promise<void>>;
  update: (owner: string, revision: number, nodes: NativeMenuNode[]) => Promise<void>;
  clear: (owner: string) => Promise<void>;
};
export const nativeMenuBridge: NativeMenuBridge = {
  listen: async receive => listen<NativeMenuEvent>("native-menu-action", event => receive(event.payload)),
  update: (owner, revision, nodes) => invoke("update_native_menu", { owner, revision, nodes }),
  clear: owner => invoke("clear_native_menu", { owner }),
};
const commands = new WeakMap<NativeMenuBridge, Promise<void>>();
function command(bridge: NativeMenuBridge, run: () => Promise<void>) {
  const next = (commands.get(bridge) ?? Promise.resolve()).then(run, run);
  commands.set(bridge, next.catch(() => {}));
  return next;
}
/** One listener, latest pending snapshot, serialized ownership and teardown. */
export class NativeMenuSession {
  private owner = crypto.randomUUID();
  private revision = 0;
  private disposed = false;
  private installed?: NativeMenuSnapshot & { revision: number };
  private ready: Promise<() => void | Promise<void>>;
  private queue: LatestRequest<NativeMenuSnapshot & { revision: number }, void>;
  constructor(private bridge: NativeMenuBridge, private fail: (error: string) => void) {
    this.ready = bridge.listen(event => {
      if (!this.disposed && event.owner === this.owner && event.revision === this.installed?.revision)
        this.installed.actions.get(event.id)?.();
    });
    // A failed listener must be visible even if no menu update is requested.
    void this.ready.catch(error => { if (!this.disposed) this.fail(errorText(error)); });
    this.queue = new LatestRequest(async snapshot => {
      await this.ready;
      await command(bridge, async () => {
        if (!this.disposed) await bridge.update(this.owner, snapshot.revision, snapshot.nodes);
      });
    });
  }
  update(snapshot: NativeMenuSnapshot) {
    if (this.disposed) return;
    const next = { ...snapshot, revision: ++this.revision };
    this.queue.request(next, result => {
      if (result instanceof Error) { this.fail(result.message); return; }
      this.installed = next;
      replaceNativeAccelerators(next.accelerators);
    });
  }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.queue.cancel();
    this.installed = undefined;
    replaceNativeAccelerators([]);
    try {
      const unlisten = await this.ready;
      try { await unlisten(); } catch (error) { this.fail(errorText(error)); }
    } catch { /* Already reported on listener failure. */ }
    try { await command(this.bridge, () => this.bridge.clear(this.owner)); }
    catch (error) { this.fail(errorText(error)); }
  }
}
