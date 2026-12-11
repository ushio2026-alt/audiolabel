import type { Analysis } from "../../lib/contracts";
import { spectrumRowBins, type DisplaySettings } from "./display-model";
import { roseus } from "./roseus";
export type Spectrum = NonNullable<Analysis["spectrum"]>;
/** Colour-only projection. No FFT or per-pixel logarithms; one bounded RGBA result. */
export function spectrumRaster(
  spectrum: Spectrum,
  height: number,
  sampleRate: number,
  display: DisplaySettings,
  stops: readonly (readonly number[])[] = roseus,
  target?: Uint8ClampedArray,
): Uint8ClampedArray {
  const { columns, bins, magnitudes, floorDb, ceilingDb, fftSize } = spectrum;
  const step = (ceilingDb - floorDb) / 255;
  const colors = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const position = i / 255 * (stops.length - 1);
    const left = Math.min(stops.length - 2, Math.floor(position));
    for (let c = 0; c < 3; c++) colors[i * 3 + c] = Math.round(stops[left][c] + (stops[left + 1][c] - stops[left][c]) * (position - left));
  }
  const boost = display.frequencyGain === 0 ? null : Float32Array.from({ length: bins }, (_, bin) =>
    display.frequencyGain * Math.log10(Math.max(1, bin) * sampleRate / fftSize / 1000) / step);
  const pixels = target ?? new Uint8ClampedArray(columns * height * 4);
  const shift = floorDb + display.spectrumGain + display.dynamicRange;
  const multiplier = 255 / display.dynamicRange;
  // With no frequency weighting the loudest source byte determines all four
  // output bytes. Compute their mapping once per raster.
  if (!boost && pixels.byteOffset % 4 === 0) {
    const rgba = new Uint8ClampedArray(256 * 4);
    for (let magnitude = 0; magnitude < 256; magnitude++) {
      const level = magnitude === 0 ? -Infinity : (magnitude * step + shift) * multiplier;
      const color = Math.max(0, Math.min(255, Math.floor(level))) * 3;
      const offset = magnitude * 4;
      rgba[offset] = colors[color];
      rgba[offset + 1] = colors[color + 1];
      rgba[offset + 2] = colors[color + 2];
      rgba[offset + 3] = level > 0 ? 255 : 0;
    }
    // Both views use native byte order, so the RGBA byte layout is preserved.
    const palette = new Uint32Array(rgba.buffer);
    const output = new Uint32Array(pixels.buffer, pixels.byteOffset, columns * height);
    // A short strip keeps its column-major magnitudes hot while RGBA writes
    // within each image row remain contiguous.
    const starts = new Int32Array(height), ends = new Int32Array(height);
    for (let y = 0; y < height; y++) {
      const [first, end] = spectrumRowBins(y, height, fftSize, sampleRate, display.frequencyScale, display.minFrequency, display.maxFrequency);
      starts[y] = first;
      ends[y] = Math.min(end, bins);
    }
    for (let left = 0; left < columns; left += 16) {
      const right = Math.min(columns, left + 16);
      for (let y = 0; y < height; y++) {
        const first = starts[y], end = ends[y], row = y * columns;
        for (let x = left; x < right; x++) {
          const start = x * bins;
          let peak = 0;
          for (let bin = first; bin < end; bin++) peak = Math.max(peak, magnitudes[start + bin]);
          output[row + x] = palette[peak];
        }
      }
    }
    return pixels;
  }
  for (let y = 0; y < height; y++) {
    const [first, end] = spectrumRowBins(y, height, fftSize, sampleRate, display.frequencyScale, display.minFrequency, display.maxFrequency);
    for (let x = 0; x < columns; x++) {
      const start = x * bins;
      let value = -Infinity;
      for (let bin = first; bin < Math.min(end, bins); bin++) {
        const magnitude = magnitudes[start + bin];
        // Zero represents the quantization floor, including exact silence.
        if (magnitude > 0) value = Math.max(value, magnitude + (boost?.[bin] ?? 0));
      }
      const normalized = (value * step + shift) * multiplier;
      const index = Math.max(0, Math.min(255, Math.floor(normalized))) * 3;
      const offset = (y * columns + x) * 4;
      pixels[offset] = colors[index];
      pixels[offset + 1] = colors[index + 1];
      pixels[offset + 2] = colors[index + 2];
      // Preserve the user's custom/background semantics below the displayed floor.
      pixels[offset + 3] = normalized <= 0 ? 0 : 255;
    }
  }
  return pixels;
}
