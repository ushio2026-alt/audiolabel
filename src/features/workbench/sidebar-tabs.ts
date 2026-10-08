export type CloseTabs = "current" | "left" | "right" | "others" | "all";
type Tab = { id: string };

/** Resolve against the clicked tab, never the active tab. Unknown IDs are harmless. */
export function tabsToClose<T extends Tab>(
  tabs: readonly T[],
  id: string,
  scope: CloseTabs,
): string[] {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return [];
  return tabs
    .filter(
      (tab, i) =>
        scope === "all" ||
        (scope === "current" && tab.id === id) ||
        (scope === "left" && i < index) ||
        (scope === "right" && i > index) ||
        (scope === "others" && tab.id !== id),
    )
    .map((tab) => tab.id);
}

export function remainingTabs<T extends Tab>(
  tabs: readonly T[],
  activeId: string | undefined,
  closed: readonly string[],
) {
  const removed = new Set(closed);
  const remaining = tabs.filter((tab) => !removed.has(tab.id));
  const activeIndex = tabs.findIndex((tab) => tab.id === activeId);
  const nextId =
    !activeId || removed.has(activeId)
      ? (tabs.slice(activeIndex + 1).find((tab) => !removed.has(tab.id))?.id ??
        remaining.at(-1)?.id)
      : activeId;
  return { tabs: remaining, activeId: nextId };
}

/** Unlimited independent instances; duplicate kinds are intentionally not deduplicated. */
export class SidebarTabs {
  private ordinals = { statistics: 0, checks: 0, pomodoro: 0 };
  private state: {
    tabs: {
      id: string;
      ordinal: number;
      reloadVersion: number;
      kind?: "pomodoro" | "checks";
    }[];
    activeId?: string;
  } = { tabs: [] };
  private listeners = new Set<() => void>();
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(state: typeof this.state) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }
  open = (kind?: "pomodoro" | "checks") => {
    const ordinal = ++this.ordinals[kind ?? "statistics"],
      id = `${kind ?? "statistics"}-${ordinal}`;
    this.publish({
      tabs: [
        ...this.state.tabs,
        { id, ordinal, reloadVersion: 0, ...(kind ? { kind } : {}) },
      ],
      activeId: id,
    });
    return id;
  };
  restore = (tab: (typeof this.state.tabs)[number]) => {
    if (this.state.tabs.some((page) => page.id === tab.id)) {
      this.activate(tab.id);
      return;
    }
    const kind = tab.kind ?? "statistics";
    this.ordinals[kind] = Math.max(this.ordinals[kind], tab.ordinal);
    this.publish({ tabs: [...this.state.tabs, tab], activeId: tab.id });
  };
  activate = (id: string) => {
    if (this.state.tabs.some((tab) => tab.id === id))
      this.publish({ ...this.state, activeId: id });
  };
  reload = (id: string) => {
    if (!this.state.tabs.some((tab) => tab.id === id)) return;
    this.publish({
      tabs: this.state.tabs.map((tab) =>
        tab.id === id ? { ...tab, reloadVersion: tab.reloadVersion + 1 } : tab,
      ),
      activeId: id,
    });
  };
  close = (id: string, scope: CloseTabs = "current") => {
    this.publish(
      remainingTabs(
        this.state.tabs,
        this.state.activeId,
        tabsToClose(this.state.tabs, id, scope),
      ),
    );
  };
}
