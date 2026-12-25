import defaults from "../../../config/defaults.json";

export type UpdatePreferences = {
  source: "github" | "custom";
  customUrl: string;
  startup: boolean;
  intervalHours: number;
  skippedVersion?: string;
};
export const defaultUpdates = defaults.updates as UpdatePreferences;
export type Release = { version: string; notes: string; unavailable?: string | null };
export interface UpdateClient {
  check(source: string | null): Promise<Release | null>;
  install(source: string | null, version: string, progress: (percent: number) => void): Promise<void>;
}
export function validFeed(value: string) {
  try {
    const url = new URL(value);
    return (
      /^https:\/\//.test(value) &&
      value.length <= 2048 &&
      !/[\s?#]/.test(value) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

type State = {
  open: boolean;
  phase: "idle" | "checking" | "current" | "available" | "skipping" | "installing" | "failed";
  source: string | null;
  release?: Release;
  badge?: Release;
  error?: string;
  progress?: number;
};

export class UpdateSession {
  private state: State = { open: false, phase: "idle", source: null };
  private preferences = defaultUpdates;
  private timer?: ReturnType<typeof setInterval>;
  private generation = 0;
  private announced?: string;
  private listeners = new Set<() => void>();
  constructor(
    private client: UpdateClient,
    private announce: (version: string) => void,
    private automaticEnabled = true,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;
  private patch(changes: Partial<State>) {
    this.state = { ...this.state, ...changes };
    this.listeners.forEach((listener) => listener());
  }
  private get feed() {
    return this.preferences.source === "github" ? null : this.preferences.customUrl;
  }
  private get busy() {
    return this.state.phase === "skipping" || this.state.phase === "installing";
  }
  configure(preferences: UpdatePreferences, start: boolean) {
    const previous = this.feed;
    const reschedule = start || this.preferences.intervalHours !== preferences.intervalHours;
    this.preferences = preferences;
    if (previous !== this.feed) {
      ++this.generation;
      this.announced = undefined;
      this.patch({
        phase: "idle",
        source: this.feed,
        release: undefined,
        badge: undefined,
        error: undefined,
      });
    }
    if (!this.automaticEnabled || !reschedule) return;
    clearInterval(this.timer);
    if (preferences.intervalHours) {
      this.timer = setInterval(() => this.automatic(), preferences.intervalHours * 3600000);
    }
    if (start && preferences.startup) this.automatic();
  }
  dispose() {
    ++this.generation;
    if (this.state.phase === "checking") this.state = { ...this.state, phase: "idle" };
    clearInterval(this.timer);
  }
  private automatic() {
    if (!this.state.open && this.state.phase !== "checking") void this.check(this.feed, false);
  }
  manual = () => this.check(this.feed, true);
  show = () => {
    if (this.state.badge && !this.busy) {
      ++this.generation;
      this.patch({
        open: true,
        source: this.feed,
        phase: "available",
        release: this.state.badge,
        error: undefined,
      });
    }
  };
  later = () => {
    if (this.busy) return;
    ++this.generation;
    this.patch({ open: false, phase: "idle", release: undefined, error: undefined });
  };
  async check(source: string | null, manual = true) {
    if (this.busy) return;
    const id = ++this.generation;
    this.patch({ phase: "checking", open: manual, source, release: undefined, error: undefined });
    try {
      if (source !== null && !validFeed(source)) throw "invalidSource";
      const release = await this.client.check(source);
      if (id !== this.generation) return;
      const visible = release && release.version !== this.preferences.skippedVersion ? release : undefined;
      this.patch({
        phase: release ? "available" : "current",
        release: release ?? undefined,
        ...(source === this.feed ? { badge: visible } : {}),
      });
      if (!manual && visible && this.announced !== visible.version) {
        this.announced = visible.version;
        this.announce(visible.version);
      }
    } catch (error) {
      if (id === this.generation)
        this.patch({ phase: "failed", error: typeof error === "string" ? error : "network" });
    }
  }
  async skip(save: (version: string) => Promise<boolean>) {
    const release = this.state.release;
    if (this.busy || !release) return;
    this.patch({ phase: "skipping", error: undefined });
    try {
      if (!(await save(release.version))) throw new Error();
      this.preferences = { ...this.preferences, skippedVersion: release.version };
      this.patch({
        phase: "idle",
        open: false,
        release: undefined,
        badge: this.state.badge?.version === release.version ? undefined : this.state.badge,
      });
    } catch {
      this.patch({ phase: "available", error: "skip" });
    }
  }
  async install(blocked: boolean) {
    const { source, release } = this.state;
    if (blocked || this.busy || !release || release.unavailable || !this.state.open) return;
    this.patch({ phase: "installing", progress: undefined, error: undefined });
    try {
      await this.client.install(source, release.version, (progress) => this.patch({ progress }));
    } catch (error) {
      this.patch({
        phase: "available",
        progress: undefined,
        error: typeof error === "string" ? error : "install",
      });
    }
  }
}
