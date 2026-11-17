// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AudioCanvas } from "./AudioCanvas";
import { defaultDisplay } from "./display-model";
import type { Analysis } from "../../lib/contracts";
import type { Range } from "./model";
it("repaints loaded waveform and spectrum together before the next frame during navigation", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const painted: string[] = [], frames: string[][] = [];
  const rasterize = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function(this: HTMLCanvasElement) {
    const element = this;
    return { setTransform() { if (element.classList.contains("audio-canvas")) painted.push(element.getAttribute("aria-label")!); },
      fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, drawImage() {},
      createImageData(width: number, height: number) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; }, putImageData: rasterize,
    } as unknown as CanvasRenderingContext2D;
  });
  const analysis: Analysis = { start: 0, end: 8, peaks: [[-1,1],[-.5,.5]], spectrum: { columns: 4, bins: 2, fftSize: 2, firstCenter: 0, frameStep: 2, floorDb: -160, ceilingDb: 0, magnitudes: new Uint8Array(8).fill(128), sampledOverview: true } };
  function Pair({view}: {view: Range}) {
    useLayoutEffect(() => { frames.push([...painted]); }, [view]);
    const props = { analysis, view, theme:"dark", height:64, width:320, ticks:[], amplitudeZoom:1, sampleRate:16000, display:defaultDisplay, yTicks:[], channelLabel:"CH1" };
    return <><AudioCanvas {...props} mode="waveform"/><AudioCanvas {...props} mode="spectrum"/></>;
  }
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
  try {
    act(() => root.render(<Pair view={[0,8]}/>));
    expect(rasterize).toHaveBeenCalledTimes(1);
    painted.length=0;
    act(() => root.render(<Pair view={[2,6]}/>));
    expect(frames.at(-1)).toHaveLength(2);
    expect(rasterize).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals(); }
});
