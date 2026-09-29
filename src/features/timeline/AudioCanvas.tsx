import { roseus } from "./roseus";
import { t, useLocale } from "../../lib/i18n";
import { memo, useEffect, useRef } from "react";
import type { Analysis } from "../../lib/contracts";
import { amplitudeTicks, fractionAt, type Range, type TimeTick } from "./model";
import {
  spectrumRowBins,
  frequencyTicks,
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
}: {
  channelLabel?: string;
  rasterMaxHeight?: number;
  analysis: Analysis;
  mode: ViewMode;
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
  // One bounded raster. Horizontal resize/pan reuses colors instead of rebuilding every pixel.
  const raster = useRef<{
    spectrum: NonNullable<Analysis["spectrum"]>;
    key: string;
    bitmap: HTMLCanvasElement;
  } | null>(null);
  useEffect(() => {
    const element = canvas.current,
      ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    element.width = Math.round(width * dpr);
    element.height = Math.round(height * dpr);
    ctx.scale(element.width / width, element.height / height);
    const css = getComputedStyle(element),
      token = (name: string) => css.getPropertyValue(name).trim();
    const waveHeight = mode === "both" ? height / 2 : height;
    const spectralTop = mode === "both" ? waveHeight : 0;
    ctx.fillStyle = display.spectrumBackground ?? token("--canvas");
    ctx.fillRect(0, 0, width, height);
    if (mode !== "spectrum") {
      ctx.fillStyle = display.waveBackground ?? token("--canvas");
      ctx.fillRect(0, 0, width, waveHeight);
    }
    if (mode !== "waveform" && analysis.spectrum) {
      const s = analysis.spectrum;
      const rasterHeight = Math.min(
        rasterMaxHeight,
        Math.max(64, Math.ceil((height - spectralTop) / 64) * 64),
      );
      const key = `${rasterHeight}/${theme}/${display.palette}/${display.dynamicRange}/${display.frequencyScale}/${sampleRate}`;
      if (raster.current?.spectrum !== s || raster.current.key !== key) {
        const bitmap = document.createElement("canvas");
        bitmap.width = s.columns;
        bitmap.height = rasterHeight;
        const target = bitmap.getContext("2d");
        if (!target) return;
        const pixels = target.createImageData(bitmap.width, bitmap.height);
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
        const palette = Array.from({ length: 256 }, (_, value) => {
          const db = s.floorDb + (value / 255) * (s.ceilingDb - s.floorDb);
          const scaled =
            Math.max(
              0,
              Math.min(1, (db + display.dynamicRange) / display.dynamicRange),
            ) *
            (stops.length - 1);
          const index = Math.min(stops.length - 2, Math.floor(scaled)),
            mix = scaled - index;
          return stops[index].map((v, i) =>
            Math.round(v + (stops[index + 1][i] - v) * mix),
          );
        });
        for (let y = 0; y < bitmap.height; y++) {
          const [low, high] = spectrumRowBins(
            y,
            bitmap.height,
            s.fftSize,
            sampleRate,
            display.frequencyScale,
          );
          for (let x = 0; x < s.columns; x++) {
            let magnitude = 0;
            for (let bin = low; bin <= high; bin++)
              magnitude = Math.max(magnitude, s.magnitudes[x * s.bins + bin]);
            const offset = (y * s.columns + x) * 4;
            const color = palette[magnitude];
            pixels.data[offset] = color[0];
            pixels.data[offset + 1] = color[1];
            pixels.data[offset + 2] = color[2];
            pixels.data[offset + 3] =
              s.floorDb + (magnitude / 255) * (s.ceilingDb - s.floorDb) <=
              -display.dynamicRange
                ? 0
                : 255;
          }
        }
        target.putImageData(pixels, 0, 0);
        raster.current = { spectrum: s, key, bitmap };
      }
      const bitmap = raster.current.bitmap;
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
    ctx.strokeStyle = token("--grid");
    ctx.lineWidth = 1;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    if (mode !== "spectrum" && display.waveGrid) {
      ctx.strokeStyle = display.waveGridColor ?? token("--grid");
      for (const tick of ticks.filter((t) => t.major))
        line(tick.fraction * width, 0, tick.fraction * width, waveHeight);
    }
    if (mode !== "waveform" && display.spectrumGrid) {
      ctx.strokeStyle = display.spectrumGridColor ?? token("--grid");
      for (const tick of ticks.filter((t) => t.major))
        line(tick.fraction * width, spectralTop, tick.fraction * width, height);
    }
    if (mode !== "spectrum") {
      ctx.strokeStyle = display.waveGridColor ?? token("--grid");
      if (display.waveGrid)
        for (const tick of amplitudeTicks(
          amplitudeZoom,
          waveHeight,
          display.amplitudeScale,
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
      ctx.strokeStyle = display.spectrumGridColor ?? token("--grid");
      for (const tick of frequencyTicks(sampleRate / 2, display.frequencyScale))
        line(
          0,
          spectralTop + tick.fraction * (height - spectralTop),
          width,
          spectralTop + tick.fraction * (height - spectralTop),
        );
    }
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
  ]);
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
