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
