import { expect,it,vi } from "vitest";
import { NativeMenuSession,type NativeMenuBridge,type NativeMenuEvent,type NativeMenuSnapshot } from "./native-menu-session";
function setup(){
 let receive:(event:NativeMenuEvent)=>void=()=>{};
 const unlisten=vi.fn();const bridge:NativeMenuBridge={listen:vi.fn(async handler=>{receive=handler;return unlisten;}),update:vi.fn(async()=>{}),clear:vi.fn(async()=>{})};
 const fail=vi.fn();const session=new NativeMenuSession(bridge,fail);
 const snapshot=(action=vi.fn()):NativeMenuSnapshot=>({nodes:[],actions:new Map([['action',action]]),accelerators:[]});
 const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
 const event=()=>{const [owner,revision]=vi.mocked(bridge.update).mock.calls.at(-1)!;return {owner,revision,id:'action'};};
 return {session,bridge,fail,unlisten,snapshot,flush,event,receive:(event:NativeMenuEvent)=>receive(event)};
}
it('bounds pending work, ignores old events, and disposes the listener and native ownership',async()=>{
 const f=setup();let finish!:()=>void;
 vi.mocked(f.bridge.update).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 f.session.update(f.snapshot());await f.flush();
 const action=vi.fn();for(let i=0;i<400;i++)f.session.update(f.snapshot(action));
 expect(f.bridge.update).toHaveBeenCalledTimes(1);const old=f.event();finish();await f.flush();
 expect(f.bridge.update).toHaveBeenCalledTimes(2);f.receive(old);expect(action).not.toHaveBeenCalled();
 f.receive(f.event());expect(action).toHaveBeenCalledOnce();
 await f.session.dispose();await f.session.dispose();f.receive(f.event());
 expect(action).toHaveBeenCalledOnce();expect(f.unlisten).toHaveBeenCalledOnce();expect(f.bridge.clear).toHaveBeenCalledOnce();
});
it('reports a failed update and preserves the previous effective actions',async()=>{
 const f=setup(),before=vi.fn();f.session.update(f.snapshot(before));await f.flush();const previous=f.event();
 vi.mocked(f.bridge.update).mockRejectedValueOnce(new Error('native failed'));
 f.session.update(f.snapshot());await f.flush();expect(f.fail).toHaveBeenCalledWith('native failed');f.receive(previous);expect(before).toHaveBeenCalledOnce();await f.session.dispose();
});
it('cleans up a listener that arrives after disposal and never starts the pending menu',async()=>{
 const f=setup();let registered!:()=>void;const unlisten=vi.fn();
 const bridge={...f.bridge,listen:()=>new Promise<()=>void>(resolve=>{registered=()=>resolve(unlisten);})};
 await f.session.dispose();const session=new NativeMenuSession(bridge,f.fail);session.update(f.snapshot());const disposal=session.dispose();
 registered();await disposal;expect(unlisten).toHaveBeenCalledOnce();expect(bridge.update).not.toHaveBeenCalled();expect(bridge.clear).toHaveBeenCalledTimes(2);
});
it('reports listener and teardown failures without an unhandled rejection',async()=>{
 const f=setup();await f.session.dispose();
 const bridge={...f.bridge,listen:async()=>{throw new Error('listen failed');},clear:async()=>{throw new Error('clear failed');}};
 const session=new NativeMenuSession(bridge,f.fail);await f.flush();await session.dispose();expect(f.fail).toHaveBeenCalledWith('listen failed');expect(f.fail).toHaveBeenCalledWith('clear failed');
});
it('does not complete disposal until asynchronous unsubscription has finished',async()=>{
 const f=setup();let finish!:()=>void;
 f.unlisten.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
 f.session.update(f.snapshot());await f.flush();
 let disposed=false;const cleanup=f.session.dispose().then(()=>{disposed=true;});
 await f.flush();
 try{expect(disposed).toBe(false);}finally{finish();await cleanup;}
});
