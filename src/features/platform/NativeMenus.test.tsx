// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeMenus } from "./NativeMenus";
import { handledNatively, replaceNativeAccelerators } from "../shortcuts/native-accelerators";
import type { MenuAction } from "../../components/ui/Menubar";
type Entry = { text?: string; accelerator?: string; enabled?: boolean; action?: () => void; items?: Entry[] };
const bridge = vi.hoisted(() => ({ menus: [] as Entry[][], installed: [] as Entry[][] }));
vi.mock('../../lib/desktop', () => ({ native: true, errorText: String }));
vi.mock('@tauri-apps/api/menu', () => ({ Menu: { new: vi.fn(async ({ items }: { items: Entry[] }) => {
  bridge.menus.push(items);
  return { setAsAppMenu: async () => { bridge.installed.push(items); }, close: async () => {} };
}) } }));
let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); bridge.menus.length=0; bridge.installed.length=0; host=document.createElement('div'); document.body.append(host); root=createRoot(host); replaceNativeAccelerators([]); });
afterEach(() => { act(() => root.unmount()); host.remove(); replaceNativeAccelerators([]); vi.unstubAllGlobals(); });
const leaves = (items: Entry[]): Entry[] => items.flatMap(i => i.items ? leaves(i.items) : [i]);
async function render(items: MenuAction[], platform='macos') {
  await act(async () => root.render(<><NativeMenus menus={[{label:'Test',items}]} platform={platform} onError={(e)=>{throw new Error(e);}}/><button data-shortcut-recorder>record</button><input aria-label="text"/></>));
}
it('installs only native-owned chords and suspends accelerators for a recorder, including stale callbacks', async () => {
  const open=vi.fn(), add=vi.fn();
  await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',action:open},{id:'addDivider',label:'Divider',shortcut:'KeyD',action:add}]);
  const before=leaves(bridge.installed.at(-1)!);
  const openEntry=before.find(e=>e.text==='Open')!;
  expect(openEntry.accelerator).toBe('Cmd+KeyO');
  expect(before.find(e=>e.text?.startsWith('Divider'))?.accelerator).toBeUndefined();
  expect(handledNatively('KeyD')).toBe(false); expect(handledNatively('Meta+KeyO')).toBe(true);
  await act(async () => host.querySelector('button')!.focus());
  expect(leaves(bridge.installed.at(-1)!).find(e=>e.text==='Open')?.accelerator).toBeUndefined();
  openEntry.action!(); expect(open).not.toHaveBeenCalled();
  expect(handledNatively('Meta+KeyO')).toBe(false);
  await act(async () => host.querySelector('button')!.blur());
  expect(handledNatively('Meta+KeyO')).toBe(true);
  leaves(bridge.installed.at(-1)!).find(e=>e.text==='Open')!.action!(); expect(open).toHaveBeenCalledOnce();
});
it('resolves old native menu callbacks against live disabled state', async () => {
  const command=vi.fn();
  await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',action:command}]);
  const old=leaves(bridge.installed.at(-1)!).find(e=>e.text==='Open')!;
  await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',disabled:true,action:command}]);
  old.action!(); expect(command).not.toHaveBeenCalled(); expect(handledNatively('Meta+KeyO')).toBe(false);
});
it.each(['windows','linux','browser'])('does not reserve web shortcuts on %s', async platform => {
  await render([{id:'openFile',label:'Open',shortcut:'Control+KeyO',action:vi.fn()}], platform);
  expect(bridge.installed).toEqual([]); expect(handledNatively('Control+KeyO')).toBe(false);
});
