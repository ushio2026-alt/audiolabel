// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { client } from "../../lib/desktop";
import { acquireStatusIcon } from "./status-icon-resources";
it("shares one read and URL across consumers, then releases it with the last owner", async () => {
  const original = client.readStatusIcon;
  const read = vi.fn(async () => new Uint8Array([71,73,70])); client.readStatusIcon = read;
  const create = vi.fn(() => "blob:icon"); const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  try {
    const first = acquireStatusIcon("shared.gif"), second = acquireStatusIcon("shared.gif");
    expect(await first.ready).toBe("blob:icon"); expect(await second.ready).toBe("blob:icon");
    expect(read).toHaveBeenCalledTimes(1); expect(create).toHaveBeenCalledTimes(1);
    first.release(); first.release(); expect(revoke).not.toHaveBeenCalled();
    second.release(); expect(revoke).toHaveBeenCalledOnce();
  } finally { client.readStatusIcon = original; vi.unstubAllGlobals(); }
});
it("does not create a URL when all consumers leave during a pending read", async () => {
  let resolve!: (bytes: Uint8Array) => void;
  const original = client.readStatusIcon;
  client.readStatusIcon = () => new Promise(r => { resolve = r; });
  const create = vi.fn(); vi.stubGlobal("URL", class extends URL { static createObjectURL = create; });
  try { const owner = acquireStatusIcon("cancelled.gif"); owner.release(); resolve(new Uint8Array([1])); await owner.ready; expect(create).not.toHaveBeenCalled(); }
  finally { client.readStatusIcon = original; vi.unstubAllGlobals(); }
});

it("shares one WebM player and stops decoder, animation, listener and URL with the last sink", async () => {
  const { paintStatusVideo } = await import("./status-icon-resources");
  const original = client.readStatusIcon;
  client.readStatusIcon = vi.fn(async () => new Uint8Array([1]));
  const video = document.createElement('video');
  const pause = vi.spyOn(video,'pause').mockImplementation(()=>{});
  const load = vi.spyOn(video,'load').mockImplementation(()=>{});
  const play = vi.spyOn(video,'play').mockResolvedValue();
  const remove = vi.spyOn(video,'removeEventListener');
  const create = document.createElement.bind(document);
  vi.spyOn(document,'createElement').mockImplementation((tag,options)=>tag==='video'?video:create(tag,options));
  const revoke=vi.fn();vi.stubGlobal('URL',class extends URL{static createObjectURL=vi.fn(()=> 'blob:shared-video');static revokeObjectURL=revoke;});
  const frame=vi.fn(()=>1),cancel=vi.fn();vi.stubGlobal('requestAnimationFrame',frame);vi.stubGlobal('cancelAnimationFrame',cancel);
  try {
    const sink=()=>({canvas:document.createElement('canvas'),fit:'contain' as const,fail:vi.fn()});
    const first=paintStatusVideo('shared.webm',sink()),second=paintStatusVideo('shared.webm',sink());
    for(let i=0;i<8;i++)await Promise.resolve();
    expect(client.readStatusIcon).toHaveBeenCalledOnce();expect(play).toHaveBeenCalledOnce();expect(frame).toHaveBeenCalledOnce();
    first();expect(pause).not.toHaveBeenCalled();second();
    expect(pause).toHaveBeenCalledOnce();expect(load).toHaveBeenCalledOnce();expect(video.hasAttribute('src')).toBe(false);
    expect(cancel).toHaveBeenCalledWith(1);expect(remove).toHaveBeenCalledWith('error',expect.any(Function));expect(revoke).toHaveBeenCalledOnce();
  }finally{client.readStatusIcon=original;vi.restoreAllMocks();vi.unstubAllGlobals();}
});

it("does not revive video animation when play resolves after the last sink has left", async () => {
  const { paintStatusVideo } = await import("./status-icon-resources");
  const original=client.readStatusIcon;client.readStatusIcon=async()=>new Uint8Array([1]);
  const video=document.createElement('video');let started!:()=>void;
  vi.spyOn(video,'play').mockImplementation(()=>new Promise(resolve=>{started=resolve;}));
  vi.spyOn(video,'pause').mockImplementation(()=>{});vi.spyOn(video,'load').mockImplementation(()=>{});
  const canvas=document.createElement('canvas'),create=document.createElement.bind(document);
  vi.spyOn(document,'createElement').mockImplementation((tag,options)=>tag==='video'?video:create(tag,options));
  vi.stubGlobal('URL',class extends URL{static createObjectURL=()=> 'blob:late-video';static revokeObjectURL=vi.fn();});
  const frame=vi.fn(()=>1);vi.stubGlobal('requestAnimationFrame',frame);vi.stubGlobal('cancelAnimationFrame',vi.fn());
  try{
    const stop=paintStatusVideo('late.webm',{canvas,fit:'contain',fail:vi.fn()});
    for(let i=0;i<8;i++)await Promise.resolve();stop();started();for(let i=0;i<8;i++)await Promise.resolve();
    expect(frame).not.toHaveBeenCalled();expect(URL.revokeObjectURL).toHaveBeenCalledOnce();expect(video.hasAttribute('src')).toBe(false);
  }finally{client.readStatusIcon=original;vi.restoreAllMocks();vi.unstubAllGlobals();}
});
