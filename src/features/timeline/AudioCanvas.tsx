import type { AxisTick } from "./axis-ticks";
import { roseus } from "./roseus";
import { spectrumRaster } from "./spectrum-raster";
import { t, useLocale } from "../../lib/i18n";
import { memo, useCallback, useLayoutEffect, useRef } from "react";
import type { Analysis } from "../../lib/contracts";
import { fractionAt, type Range, type TimeTick } from "./model";
import {
  canvasColorTokens,
  spectrumExtent,
  type DisplaySettings,
} from "./display-model";
export type ViewMode = "waveform" | "spectrum" | "both";
export const AudioCanvas = memo(function AudioCanvas({
  analysis,
  mode,
  theme,
  height,
  width,
  ticks,
  amplitudeZoom,
  view,
  sampleRate,
  display,
  channelLabel,
  rasterMaxHeight = 1024,
  rasterCacheBytes = 64 * 1024 * 1024,
  yTicks,
}: {
  channelLabel?: string;
  rasterMaxHeight?: number;
  rasterCacheBytes?: number;
  analysis: Analysis;
  mode: Exclude<ViewMode, "both">;
  yTicks: AxisTick[];
  theme: string;
  height: number;
  width: number;
  ticks: TimeTick[];
  amplitudeZoom: number;
  view: Range;
  sampleRate: number;
  display: DisplaySettings;
}) {
  useLocale();
  const canvas = useRef<HTMLCanvasElement>(null);
  // Two recent color rasters share a byte budget. Weak references do not pin analysis payloads.
  const rasters = useRef<{
    spectrum: WeakRef<NonNullable<Analysis["spectrum"]>>;
    key: string;
    bitmap: HTMLCanvasElement;
    pixels: ImageData;
  }[]>([]);
  const draw = useCallback(() => {
    const element = canvas.current,
      ctx = element?.getContext("2d");
    if (!element || !ctx || width <= 0 || height <= 0) return;
    if (mode === "waveform" || !analysis.spectrum) {
      for (const cached of rasters.current) cached.bitmap.width = cached.bitmap.height = 0;
      rasters.current = [];
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
    if (element.width !== pixelWidth) element.width = pixelWidth;
    if (element.height !== pixelHeight) element.height = pixelHeight;
    ctx.setTransform(element.width / width, 0, 0, element.height / height, 0, 0);
    const css = getComputedStyle(element),
      token = (name: string) => css.getPropertyValue(name).trim();
    const waveHeight = height;
    const spectralTop = 0;
    ctx.fillStyle =
      display.spectrumBackground ?? token(canvasColorTokens.spectrumBackground);
    ctx.fillRect(0, 0, width, height);
    if (mode !== "spectrum") {
      ctx.fillStyle =
        display.waveBackground ?? token(canvasColorTokens.waveBackground);
      ctx.fillRect(0, 0, width, waveHeight);
    }
    if (mode !== "waveform" && analysis.spectrum) {
      const s = analysis.spectrum;
      const rasterHeight = Math.min(
        rasterMaxHeight,
        Math.max(1, Math.floor(rasterCacheBytes / (s.columns * 8))),
        Math.max(64, Math.ceil((height - spectralTop) * dpr / 64) * 64),
      );
      const key = `${rasterHeight}/${theme}/${display.palette}/${display.dynamicRange}/${display.frequencyScale}/${display.minFrequency}/${display.maxFrequency}/${display.spectrumGain}/${display.frequencyGain}/${sampleRate}`;
      const index = rasters.current.findIndex(cached => cached.spectrum.deref() === s && cached.key === key);
      let raster = index < 0 ? undefined : rasters.current.splice(index, 1)[0];
      let reusable: typeof raster;
      const bytes = s.columns * rasterHeight * 8; // Bitmap plus CPU ImageData.
      while (rasters.current.length && (rasters.current.length >= 2 ||
        bytes + rasters.current.reduce((sum, cached) => sum + cached.pixels.data.byteLength * 2, 0) > rasterCacheBytes)) {
        const victim = rasters.current.shift()!;
        if (!raster && !reusable) reusable = victim;
        else victim.bitmap.width = victim.bitmap.height = 0;
      }
      if (!raster) {
        const bitmap = reusable?.bitmap ?? document.createElement("canvas");
        if (bitmap.width !== s.columns) bitmap.width = s.columns;
        if (bitmap.height !== rasterHeight) bitmap.height = rasterHeight;
        const target = bitmap.getContext("2d");
        if (!target) return;
        const previous = reusable?.pixels;
        const pixels = previous?.width === bitmap.width && previous.height === bitmap.height
          ? previous : target.createImageData(bitmap.width, bitmap.height);
        const stops =
          display.palette === "roseus"
            ? roseus
            : display.palette === "gray"
              ? [
                  [255, 255, 255],
                  [0, 0, 0],
                ]
              : display.palette === "gray-reversed"
                ? [
                    [0, 0, 0],
                    [255, 255, 255],
                  ]
                : Array.from({ length: 6 }, (_, i) =>
                    token(`--spectrum-${display.palette}-${i}`)
                      .split(",")
                      .map(Number),
                  );
        spectrumRaster(s, bitmap.height, sampleRate, display, stops, pixels.data);
        target.putImageData(pixels, 0, 0);
        raster = { spectrum: new WeakRef(s), key, bitmap, pixels };
      }
      rasters.current.push(raster);
      const bitmap = raster.bitmap;
      ctx.imageSmoothingEnabled = false;
      const extent = spectrumExtent(
        s.firstCenter,
        s.frameStep,
        s.columns,
        view,
        width,
      );
      ctx.drawImage(
        bitmap,
        extent.x,
        spectralTop,
        extent.width,
        height - spectralTop,
      );
    }
    // The exact same tick fractions drive axes AND grids in every view.
    ctx.lineWidth = 1;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    // Match the ruler's 1px stroke center even at the first and last column.
    const timeGrid = (top: number, bottom: number) => {
      for (const tick of ticks) {
        if (!tick.major) continue;
        const x = Math.max(0.5, Math.min(width - 0.5, tick.fraction * width));
        line(x, top, x, bottom);
      }
    };
    if (mode !== "spectrum" && display.waveGrid) {
      ctx.strokeStyle =
        display.waveGridColor ?? token(canvasColorTokens.waveGridColor);
      timeGrid(0, waveHeight);
    }
    if (mode !== "waveform" && display.spectrumGrid) {
      ctx.strokeStyle =
        display.spectrumGridColor ?? token(canvasColorTokens.spectrumGridColor);
      timeGrid(spectralTop, height);
    }
    if (mode !== "spectrum") {
      ctx.strokeStyle =
        display.waveGridColor ?? token(canvasColorTokens.waveGridColor);
      if (display.waveGrid)
        for (const tick of yTicks.filter(
          (tick) => tick.fraction > 0 && tick.fraction < 1,
        ))
          line(
            0,
            tick.fraction * waveHeight,
            width,
            tick.fraction * waveHeight,
          );
      ctx.strokeStyle = token(`--wave-${display.waveColor}`);
      ctx.beginPath();
      analysis.peaks.forEach(([low, high], i) => {
        const time =
          analysis.start +
          ((i + 0.5) / analysis.peaks.length) * (analysis.end - analysis.start);
        const x = fractionAt(time, view) * width;
        ctx.moveTo(
          x,
          waveHeight / 2 -
            (Math.max(-1, Math.min(1, high * amplitudeZoom)) * waveHeight) / 2,
        );
        ctx.lineTo(
          x,
          waveHeight / 2 -
            (Math.max(-1, Math.min(1, low * amplitudeZoom)) * waveHeight) / 2,
        );
      });
      ctx.stroke();
    }
    if (mode !== "waveform" && display.spectrumGrid) {
      ctx.strokeStyle =
        display.spectrumGridColor ?? token(canvasColorTokens.spectrumGridColor);
      for (const tick of yTicks.filter(
        (tick) => tick.fraction > 0 && tick.fraction < 1,
      ))
        line(
          0,
          spectralTop + tick.fraction * (height - spectralTop),
          width,
          spectralTop + tick.fraction * (height - spectralTop),
        );
    }
    // Hide the static placeholder only after the new spectrum has actually been painted.
    element.dataset.ready = String(mode === "waveform" || !!analysis.spectrum);
  }, [
    analysis,
    mode,
    theme,
    height,
    width,
    ticks,
    amplitudeZoom,
    view,
    sampleRate,
    display,
    rasterMaxHeight,
    rasterCacheBytes,
    yTicks,
  ]);
  useLayoutEffect(() => {
    const element = canvas.current;
    return () => {
      for (const cached of rasters.current) cached.bitmap.width = cached.bitmap.height = 0;
      rasters.current = [];
      if (element) element.width = element.height = 0;
    };
  }, []);
  // Every pane commits the same time coordinates before paint. Cached navigation
  // only blits the raster; new data is colored once and becomes visible atomically.
  useLayoutEffect(draw, [draw]);
  return (
    <canvas
      ref={canvas}
      className="audio-canvas"
      role="img"
      aria-label={
        mode === "waveform"
          ? channelLabel
            ? t("{0} 波形", [channelLabel])
            : t("波形")
          : `${channelLabel ?? ""} ${t("音频视图，{0} 点 Hann 窗频谱", [display.fftSize])}`
      }
    />
  );
});
