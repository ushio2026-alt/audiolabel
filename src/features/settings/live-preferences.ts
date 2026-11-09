import { errorText } from "../../lib/errors";
import type { AppConfig } from "../../lib/contracts";
import type { Outcome } from "../session/annotation-session";

export type LivePreferencePatch = Pick<AppConfig, "appearance" | "fileStatusIcons" | "fileStatusIconSize"> & {
  theme?: AppConfig["workspace"]["theme"];
  time?: NonNullable<AppConfig["editor"]>["time"];
};
/** One running save and one latest patch. Only explicitly immediate fields are
 * merged into the saved configuration; unrelated form drafts never leak out. */
export class LivePreferences {
  private pending: LivePreferencePatch | undefined;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly read: () => AppConfig,
    private readonly save: (config: AppConfig) => Promise<Outcome>,
    private readonly status: (busy: boolean, error: string) => void,
  ) {}
  change(patch: LivePreferencePatch) {
    this.pending = { ...this.pending, ...patch,
      ...((this.pending?.time || patch.time) ? { time: { ...this.pending?.time, ...patch.time } } : {}),
    };
    this.status(true, "");
    if (!this.running) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.drain(), 0);
    }
  }
  private async drain() {
    this.timer = undefined;
    this.running = true;
    let error = "";
    while (this.pending) {
      const patch = this.pending;
      this.pending = undefined;
      const base = this.read();
      const next = {
        ...base,
        ...(patch.fileStatusIcons ? { fileStatusIcons: patch.fileStatusIcons } : {}),
        ...(patch.fileStatusIconSize !== undefined ? { fileStatusIconSize: patch.fileStatusIconSize } : {}),
        ...(patch.appearance ? { appearance: patch.appearance } : {}),
        ...(patch.time ? { editor: { ...base.editor, time: { ...base.editor?.time, ...patch.time } } } : {}),
        workspace: {
          ...base.workspace,
          ...(patch.theme ? { theme: patch.theme } : {}),
        },
      };
      try {
        const result = await this.save(next);
        error = result.ok ? "" : result.error.message;
      } catch (e) {
        error = errorText(e);
      }
      if (error) {
        this.pending = undefined;
        break;
      }
    }
    this.running = false;
    this.status(false, error);
  }
  dispose() {
    clearTimeout(this.timer);
    this.pending = undefined;
  }
}
