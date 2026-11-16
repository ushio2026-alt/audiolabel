// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioTracks } from './AudioTracks';
import { AudioCanvas } from './AudioCanvas';
import { defaultDisplay } from './display-model';
import type { Analysis } from '../../lib/contracts';
const analysis: Analysis = { start: 0, end: 8, peaks: [[-0.5, 0.5]], spectrum: null };
const shared = { theme: 'dark', ticks: [], amplitudeZoom: 1, view: [0, 8] as [number, number], sampleRate: 16000, display: defaultDisplay };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let draws: { width: number; height: number }[];
let imageAllocations: number;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 180));
  draws = []; imageAllocations = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    return { scale() {}, setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      fillRect: () => draws.push({ width: this.width, height: this.height }),
      createImageData: (width: number, height: number) => { imageAllocations++; return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
      putImageData() {}, drawImage() {},
    } as unknown as CanvasRenderingContext2D;
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});

it('marks a spectrum ready only after drawing, and resets readiness for the next file', () => {
  const ready: Analysis = { ...analysis, spectrum: { columns: 1, bins: 3, fftSize: 4, firstCenter: 0, frameStep: 1, floorDb: -160, ceilingDb: 0, magnitudes: new Uint8Array([0, 160, 120]), sampledOverview: false } };
  const render = (key: string, data: Analysis, analysisError = false) => act(() => root.render(<AudioTracks key={key} {...shared} analysis={data} channels={1} mode="spectrum" selectedChannels={[]} selection={[0, 0]} controls={() => null} viewportHeight={180} onHeightChange={() => {}} analysisError={analysisError} />));
  render('a', analysis);
  expect(host.querySelector('canvas')?.getAttribute('data-ready')).toBe('false');
  render('a', ready);
  expect(host.querySelector('canvas')?.getAttribute('data-ready')).toBe('true');
  render('b', analysis);
  expect(host.querySelector('canvas')?.getAttribute('data-ready')).toBe('false');
  render('b', analysis, true);
  expect(host.textContent).toContain('频谱暂不可用');
  expect(host.textContent).not.toContain('频谱准备中');
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('paints at the measured size on both initial mount and a file remount without waiting for ResizeObserver', () => {
  const render = (key: string) => act(() => root.render(<AudioTracks key={key} {...shared} analysis={analysis} channels={1} mode="waveform" selectedChannels={[]} selection={[0, 0]} controls={() => null} viewportHeight={180} onHeightChange={() => {}} />));
  render('a');
  const first = host.querySelector('canvas');
  render('b');
  expect(host.querySelector('canvas')).not.toBe(first);
  expect(draws.length).toBeGreaterThan(0);
  expect(draws.every(draw => draw.width === 600 && draw.height === 180)).toBe(true);
});

it('paints a ready waveform before the parent layout phase completes', () => {
  let paintedBeforeLayout = false;
  function Parent() {
    useLayoutEffect(() => { paintedBeforeLayout = draws.length > 0; }, []);
    return <AudioCanvas {...shared} analysis={analysis} mode="waveform" height={180} width={600} yTicks={[]} />;
  }
  act(() => root.render(<Parent />));
  expect(paintedBeforeLayout).toBe(true);
});

it('keeps expensive spectrum paint out of the layout phase and shows a static pending state', () => {
  let drawsInLayout = -1;
  function Parent() {
    useLayoutEffect(() => { drawsInLayout = draws.length; }, []);
    return <AudioTracks {...shared} analysis={analysis} channels={1} mode="spectrum" selectedChannels={[]} selection={[0, 0]} controls={() => null} viewportHeight={180} onHeightChange={() => {}} />;
  }
  act(() => root.render(<Parent />));
  expect(drawsInLayout).toBe(0);
  expect(host.textContent).toContain('频谱准备中');
  expect(host.querySelector('.spectrum-placeholder .spinner')).toBeNull();
});

it('keeps one colour bitmap through 400 analyses and releases canvas backing stores on unmount', () => {
  const bitmaps: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = create(tag, options);
    if(tag === 'canvas') bitmaps.push(element as HTMLCanvasElement);
    return element;
  });
  for(let i=0;i<400;i++){
    const spectrum = { columns: 2, bins: 3, fftSize: 4, firstCenter: 0, frameStep: 1, floorDb: -160, ceilingDb: 0,
      magnitudes:new Uint8Array([0,160,120,0,180,150]),sampledOverview:false };
    act(()=>root.render(<AudioCanvas {...shared} display={{...defaultDisplay,palette:'gray'}} analysis={{...analysis,spectrum}}
      mode="spectrum" width={600} height={180} yTicks={[]} />));
  }
  expect(bitmaps).toHaveLength(2); // The visible canvas and one reusable bitmap.
  expect(imageAllocations).toBe(1);
  const visible=host.querySelector('canvas')!;
  act(()=>root.unmount());
  expect(visible.width).toBe(0);expect(visible.height).toBe(0);
  expect(bitmaps.every(bitmap=>bitmap.width===0&&bitmap.height===0)).toBe(true);
  root=createRoot(host);
});

it('keeps resized heights, selected sources and canvases attached to channels through mixed views and reordering', () => {
  const data = { ...analysis, channelAnalyses: [analysis, analysis, analysis] };
  const render = (order: number[]) => act(() => root.render(<AudioTracks {...shared} analysis={data} channels={3} mode="waveform"
    channelOrder={order} channelModes={["waveform", "both", "spectrum"]} selectedChannels={[0, 2]} selection={[0.2, 0.4]}
    controls={() => null} viewportHeight={600} onHeightChange={() => {}} />));
  render([0, 1, 2]);
  const first = host.querySelector('[data-audio-channel="0"]')!;
  const heights = Array.from(host.querySelectorAll<HTMLElement>('.channel-lane'), lane => lane.style.height);
  act(() => first.querySelector('[role="separator"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  expect(Array.from(host.querySelectorAll<HTMLElement>('.channel-lane'), lane => lane.style.height)).toEqual(['210px', heights[1], heights[2]]);
  render([2, 0, 1]);
  expect(Array.from(host.querySelectorAll<HTMLElement>('.channel-lane'), lane => lane.dataset.audioChannel)).toEqual(['2', '0', '1']);
  expect(host.querySelector('[data-audio-channel="0"]')).toBe(first);
  expect((first as HTMLElement).style.height).toBe('210px');
  for (const index of [0, 1, 2]) {
    const lane = host.querySelector(`[data-audio-channel="${index}"]`)!;
    expect(lane.querySelectorAll('.audio-pane')).toHaveLength(index === 1 ? 2 : 1);
    expect(!!lane.querySelector('.time-selection')).toBe(index !== 1);
  }
});

it('rasterizes all four source channels at Retina height instead of stretching a quarter-height bitmap', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  const bitmaps: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = create(tag, options);
    if (tag === 'canvas') bitmaps.push(element as HTMLCanvasElement);
    return element;
  });
  const track: Analysis = { ...analysis, spectrum: { columns: 1024, bins: 3, fftSize: 4,
    firstCenter: 0, frameStep: 1, floorDb: -160, ceilingDb: 0, magnitudes: new Uint8Array(3072), sampledOverview: false } };
  act(() => root.render(<AudioTracks {...shared} analysis={{ ...analysis, channelAnalyses: [track, track, track, track] }}
    channels={4} mode="spectrum" selectedChannels={[]} selection={[0, 0]} controls={() => null} viewportHeight={720} onHeightChange={() => {}} />));
  const offscreen = bitmaps.filter(bitmap => !bitmap.isConnected);
  expect(offscreen).toHaveLength(4);
  expect(offscreen.every(bitmap => bitmap.height >= 360)).toBe(true);
  expect(offscreen.reduce((bytes, bitmap) => bytes + bitmap.width * bitmap.height * 4, 0)).toBeLessThanOrEqual(32 * 1024 * 1024);
});
