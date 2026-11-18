import type { DesktopClient } from "../../lib/contracts";
import { errorText } from "../../lib/errors";
type Scope = "saved" | "all";
type Exported = { path: string; files: number; bytes: number };
type Outcome = { kind: "exported"; value: Exported } | { kind: "cancelled" | "busy" } | { kind: "error"; error: string };
/** Owns picker lifetime and single-flight submission. The request keeps its workspace
 * identity while the picker is open; a closed workspace cannot submit a stale scope. */
export class AnnotationExportSession {
  private busy = false;
  private listeners = new Set<() => void>();
  constructor(private client: Pick<DesktopClient, "exportWorkspaceAnnotations">,
    private chooseDirectory: () => Promise<string | null>,
    private workspaceAvailable: (workspace: string) => boolean) {}
  getSnapshot = () => this.busy;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private setBusy(value: boolean) { this.busy = value; this.listeners.forEach(listener => listener()); }
  async run(workspace: string, scope: Scope, directory?: string | null): Promise<Outcome> {
    if (this.busy) return { kind: "busy" };
    this.setBusy(true);
    try {
      if (!this.client.exportWorkspaceAnnotations) throw new Error("浏览器演示不支持标注文件导出");
      const destination = directory || await this.chooseDirectory();
      if (!destination) return { kind: "cancelled" };
      if (!this.workspaceAvailable(workspace)) throw new Error("工作区已关闭，请重新打开后导出");
      return { kind: "exported", value: await this.client.exportWorkspaceAnnotations(workspace, scope, destination) };
    } catch (error) { return { kind: "error", error: errorText(error) }; }
    finally { this.setBusy(false); }
  }
}
