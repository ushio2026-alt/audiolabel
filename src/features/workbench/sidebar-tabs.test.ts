import { expect, it } from "vitest";
import { SidebarTabs } from "./sidebar-tabs";

it("reloads the clicked instance without recreating it or changing another instance", () => {
  const tabs = new SidebarTabs();
  const a = tabs.open(),
    b = tabs.open();
  tabs.reload(a);
  tabs.reload(a);
  expect(tabs.getSnapshot().activeId).toBe(a);
  expect(tabs.getSnapshot().tabs).toEqual([
    { id: a, ordinal: 1, reloadVersion: 2 },
    { id: b, ordinal: 2, reloadVersion: 0 },
  ]);
});

it("opens duplicate instances beyond the old limit and closes relative to the clicked tab", () => {
  const tabs = new SidebarTabs();
  const ids = Array.from({ length: 100 }, () => tabs.open());
  expect(new Set(ids).size).toBe(100);
  tabs.close(ids[50], "left");
  expect(tabs.getSnapshot().tabs.map((t) => t.id)).toEqual(ids.slice(50));
  expect(tabs.getSnapshot().activeId).toBe(ids[99]);
  tabs.close(ids[75], "right");
  expect(tabs.getSnapshot().activeId).toBe(ids[75]);
  tabs.close(ids[60], "others");
  expect(tabs.getSnapshot().tabs.map((t) => t.id)).toEqual([ids[60]]);
  tabs.close("missing", "all");
  expect(tabs.getSnapshot().tabs).toHaveLength(1);
  tabs.close(ids[60], "all");
  expect(tabs.getSnapshot()).toEqual({ tabs: [], activeId: undefined });
  expect(tabs.open()).not.toBe(ids[0]);
});

it("keeps the active tab when closing background tabs, then falls right or left", () => {
  const tabs = new SidebarTabs();
  const a = tabs.open(),
    b = tabs.open(),
    c = tabs.open();
  tabs.activate(b);
  tabs.close(a);
  expect(tabs.getSnapshot().activeId).toBe(b);
  tabs.close(b);
  expect(tabs.getSnapshot().activeId).toBe(c);
  tabs.close(c);
  expect(tabs.getSnapshot().activeId).toBeUndefined();
});

it("opens independent pomodoro tabs and restores a closed instance without duplication", () => {
  const tabs = new SidebarTabs();
  const first = tabs.open("pomodoro");
  const page = tabs.getSnapshot().tabs[0];
  tabs.open();
  const second = tabs.open("pomodoro");
  expect(second).not.toBe(first);
  expect(tabs.getSnapshot().tabs).toHaveLength(3);
  tabs.close(first);
  tabs.restore(page);
  tabs.restore(page);
  expect(tabs.getSnapshot().tabs).toHaveLength(3);
  expect(tabs.getSnapshot().activeId).toBe(first);
});

it("numbers each tab kind independently, without renumbering after close or restore", () => {
  const tabs = new SidebarTabs();
  const stats = tabs.open();
  const checks = tabs.open("checks");
  tabs.open("pomodoro");
  const checkPage = tabs.getSnapshot().tabs.find(t => t.id === checks)!;
  expect(tabs.getSnapshot().tabs.map(t => t.ordinal)).toEqual([1, 1, 1]);
  tabs.close(checks);
  tabs.open("checks");
  tabs.restore(checkPage);
  tabs.open();
  expect(tabs.getSnapshot().tabs.filter(t => t.kind === "checks").map(t => t.ordinal)).toEqual([2, 1]);
  expect(tabs.getSnapshot().tabs.filter(t => !t.kind).map(t => t.ordinal)).toEqual([1, 2]);
  expect(new Set(tabs.getSnapshot().tabs.map(t => t.id)).size).toBe(5);
  expect(tabs.getSnapshot().tabs[0].id).toBe(stats);
});
