// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeMenus } from "./NativeMenus";
import type { NativeMenuEvent, NativeMenuNode } from "./native-menu-session";
import { KeyboardActions, ShortcutProvider } from "../shortcuts/ShortcutContext";
import macos from "../../../config/shortcuts/macos.json";
import type { MenuAction } from "../../components/ui/Menubar";
const bridge = vi.hoisted(() => ({ installed: [] as {owner:string;revision:number;nodes:NativeMenuNode[]}[], receive: undefined as ((event:NativeMenuEvent)=>void)|undefined, listeners:0, blockUpdate: undefined as (()=>Promise<void>)|undefined }));
vi.mock('../../lib/desktop', () => ({ native: true, errorText: String }));
vi.mock('./native-menu-session', async importOriginal => ({...await importOriginal<typeof import('./native-menu-session')>(),nativeMenuBridge:{
 listen:async(receive:(event:NativeMenuEvent)=>void)=>{bridge.listeners++;bridge.receive=receive;return ()=>{bridge.listeners--;bridge.receive=undefined;};},
 update:async(owner:string,revision:number,nodes:NativeMenuNode[])=>{bridge.installed.push({owner,revision,nodes});await bridge.blockUpdate?.();},clear:async()=>{},
}}));
let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); bridge.installed.length=0; bridge.blockUpdate=undefined; host=document.createElement('div'); document.body.append(host); root=createRoot(host); });
afterEach(async () => { await act(async()=>root.unmount()); host.remove();expect(bridge.listeners).toBe(0); vi.unstubAllGlobals(); });
const leaves = (items: NativeMenuNode[]): NativeMenuNode[] => items.flatMap(i => i.items ? leaves(i.items) : [i]);
async function render(items: MenuAction[], platform='macos') {
 await act(async () => root.render(<><NativeMenus menus={[{label:'Test',items}]} platform={platform} onError={(e)=>{throw new Error(e);}}/><button data-shortcut-recorder>record</button><input aria-label="text"/></>));
}
function fire(text:string){const current=bridge.installed.at(-1)!;bridge.receive?.({owner:current.owner,revision:current.revision,id:leaves(current.nodes).find(node=>node.text===text)!.id});}
it('installs only native-owned chords and suspends accelerators for a recorder, including stale callbacks', async () => {
 const open=vi.fn(), add=vi.fn();
 await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',action:open},{id:'addDivider',label:'Divider',shortcut:'KeyD',action:add}]);
 const before=bridge.installed.at(-1)!;
 expect(leaves(before.nodes).find(e=>e.text==='Open')?.accelerator).toBe('Cmd+KeyO');
 expect(leaves(before.nodes).find(e=>e.text.startsWith('Divider'))?.accelerator).toBeUndefined();
 await act(async () => host.querySelector('button')!.focus());
 expect(leaves(bridge.installed.at(-1)!.nodes).find(e=>e.text==='Open')?.accelerator).toBeUndefined();
 bridge.receive?.({owner:before.owner,revision:before.revision,id:'menu.0.0'});expect(open).not.toHaveBeenCalled();

 await act(async () => host.querySelector('button')!.blur());
 expect(leaves(bridge.installed.at(-1)!.nodes).find(e=>e.text==='Open')?.accelerator).toBe('Cmd+KeyO');
 fire('Open');expect(open).toHaveBeenCalledOnce();
});
it('dispatches against live disabled state and keeps one listener across 400 state changes', async () => {
 const command=vi.fn();
 for(let i=0;i<400;i++)await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',disabled:i%2===1,action:command}]);
 expect(bridge.listeners).toBe(1);fire('Open');expect(command).not.toHaveBeenCalled();
 await render([{id:'openFile',label:'Open',shortcut:'Meta+KeyO',action:command}]);fire('Open');expect(command).toHaveBeenCalledOnce();
});
it.each(['windows','linux','browser'])('does not reserve web shortcuts on %s', async platform => {
 await render([{id:'openFile',label:'Open',shortcut:'Control+KeyO',action:vi.fn()}], platform);expect(bridge.installed).toEqual([]);
 expect(bridge.listeners).toBe(0);
});

it('does not dispatch an old item to a different preset with the same display name during an update',async()=>{
 const first=vi.fn(),second=vi.fn();await render([{id:'quick:a',label:'Preset',action:first}]);
 const old=bridge.installed.at(-1)!;let finish!:()=>void;
 bridge.blockUpdate=()=>new Promise(resolve=>{finish=resolve;});
 try{
  await render([{id:'quick:b',label:'Preset',action:second}]);
  bridge.receive?.({owner:old.owner,revision:old.revision,id:'menu.0.0'});
  expect(first).not.toHaveBeenCalled();expect(second).not.toHaveBeenCalled();
 }finally{finish();bridge.blockUpdate=undefined;await act(async()=>{for(let i=0;i<15;i++)await Promise.resolve();});}
 fire('Preset');expect(second).toHaveBeenCalledOnce();
});

it("handles a registered menu shortcut when AppKit passes its keydown to the webview", async () => {
 const open = vi.fn();
 const items: MenuAction[] = [{ id: "openFile", label: "Open File", shortcut: macos.bindings.openFile, action: open }];
 await act(async () => root.render(<ShortcutProvider bindings={macos.bindings}>
   <NativeMenus menus={[{ label: "File", items }]} platform="macos" onError={e => { throw Error(e); }}/>
   <KeyboardActions blocked={false} items={items}/>
 </ShortcutProvider>));
 expect(leaves(bridge.installed.at(-1)!.nodes).find(n => n.text === "Open File")?.accelerator).toBe("Cmd+KeyO");
 const key = new KeyboardEvent("keydown", { code: "KeyO", metaKey: true, bubbles: true, cancelable: true });
 act(() => document.body.dispatchEvent(key));
 expect(key.defaultPrevented).toBe(true);
 expect(open).toHaveBeenCalledTimes(1);
 fire("Open File");
 expect(open).toHaveBeenCalledTimes(2);
});
