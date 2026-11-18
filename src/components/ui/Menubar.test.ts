import { expect, it, vi } from "vitest";
import { bindMenuShortcuts, blockMenus, menuLeaves } from "./Menubar";
it("keeps search commands executable while blocking background menus, preserving true disabled states", () => {
  const execute = vi.fn();
  const commands = [{ label: "File", items: [
    { id: "settings" as const, label: "Settings", action: execute },
    { label: "Unavailable", disabled: true, action: vi.fn() },
    { label: "Parent", action: vi.fn(), children: [{ label: "Child", action: execute }] },
  ] }];
  const background = blockMenus(commands, true);
  expect(menuLeaves(background[0].items).every((item) => item.disabled)).toBe(true);
  const results = menuLeaves(commands[0].items);
  expect(results.map((i) => !!i.disabled)).toEqual([false, true, false]);
  results[0].action(); results[2].action();
  expect(execute).toHaveBeenCalledTimes(2);
  expect(blockMenus(commands, false)[0].items[1].disabled).toBe(true);
});

it("binds nested export commands and keeps inherited disabled state in command search", () => {
  const menus = [{ label: "Export", action: () => {}, disabled: true, children: [
    { id: "exportSavedAnnotations" as const, label: "New annotation files", action: () => {} },
    { id: "exportAllAnnotations" as const, label: "All annotation files", action: () => {} },
  ] }];
  bindMenuShortcuts(menus, { exportSavedAnnotations: "Meta+Shift+KeyE", exportAllAnnotations: "" });
  expect(menuLeaves(menus).map(item => [item.shortcut, item.disabled])).toEqual([["Meta+Shift+KeyE", true],["",true]]);
});
