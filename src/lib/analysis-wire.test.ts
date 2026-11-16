import { expect, it } from "vitest";
import { decodeAnalysis } from "./analysis-wire";
const spectrum = {columns:2,bins:3,fftSize:4,firstCenter:0,frameStep:.01,floorDb:-160,ceilingDb:0,magnitudes:[],sampledOverview:false};
const track = {start:0,end:1,peaks:[[-.5,.5]],spectrum};
function packet(metadata: unknown, payload = [0,1,127,128,254,255]) {
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  const bytes = new Uint8Array(8 + header.length + payload.length);
  bytes.set([65,76,83,49]); new DataView(bytes.buffer).setUint32(4,header.length,true);
  bytes.set(header,8);bytes.set(payload,8+header.length);return bytes.buffer;
}
it("preserves independent source spectra and shares the packet storage", () => {
  const buffer = packet({...track,spectrum:null,channelAnalyses:[track,track]},[0,1,2,3,4,5,250,251,252,253,254,255]);
  const result = decodeAnalysis(buffer);
  const first = result.channelAnalyses![0].spectrum!.magnitudes as Uint8Array;
  expect([...first]).toEqual([0,1,2,3,4,5]); expect(first.buffer).toBe(buffer);
  expect([...result.channelAnalyses![1].spectrum!.magnitudes]).toEqual([250,251,252,253,254,255]);
});
it("rejects truncated, oversized, malformed and trailing data rather than displaying it", () => {
  const valid = packet(track);
  for (const bad of [valid.slice(0,-1),new ArrayBuffer(41*1024*1024),packet({...track,spectrum:{...spectrum,columns:4097}}),packet({...track,start:1}),packet(track,[1,2,3,4,5,6,7]),packet({...track,peaks:[[null,0]]})]) expect(()=>decodeAnalysis(bad)).toThrow();
  new Uint8Array(valid)[0]=0;expect(()=>decodeAnalysis(valid)).toThrow();
});
it("supports waveform-only replies",()=>{ expect(decodeAnalysis(packet({...track,spectrum:null},[])).spectrum).toBeNull(); });

it("accepts Retina four-channel analysis without copying the native magnitude payload", () => {
  const columns = 2046, bins = 4097;
  const channel = { ...track, peaks: Array.from({length:4096}, () => [-0.5, 0.5]), spectrum: {...spectrum, columns, bins, fftSize:8192} };
  const metadata = {...track, spectrum:null, channelAnalyses:[channel,channel,channel,channel]};
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  const bytes = new Uint8Array(8 + header.length + columns*bins*4);
  bytes.set([65,76,83,49]); new DataView(bytes.buffer).setUint32(4,header.length,true); bytes.set(header,8);
  const result = decodeAnalysis(bytes.buffer);
  expect(result.channelAnalyses).toHaveLength(4);
  expect((result.channelAnalyses![3].spectrum!.magnitudes as Uint8Array).buffer).toBe(bytes.buffer);
});
