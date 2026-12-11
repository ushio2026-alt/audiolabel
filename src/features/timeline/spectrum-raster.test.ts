import { expect, it } from "vitest";
import { defaultDisplay, frequencyAt, frequencyFraction, spectrumRowBins } from "./display-model";
import { spectrumRaster, type Spectrum } from "./spectrum-raster";
import { roseus } from "./roseus";
const spectrum: Spectrum = { columns: 1, bins: 5, fftSize: 8, firstCenter: 0, frameStep: 0.01, floorDb: -255, ceilingDb: 0, magnitudes: [195, 195, 195, 195, 195], sampledOverview: false };
it("maps -60 dB to Audacity's midpoint with +20 dB gain and 80 dB range", () => {
  const pixels = spectrumRaster(spectrum, 1, 16000, defaultDisplay);
  expect([...pixels]).toEqual([...roseus[127], 255]);
  const dim = spectrumRaster(spectrum, 1, 16000, { ...defaultDisplay, spectrumGain: 0 });
  expect([...dim]).toEqual([...roseus[63], 255]);
  expect(spectrum.magnitudes).toEqual([195, 195, 195, 195, 195]);
});
it("clips below the display floor and saturates above the upper level", () => {
  expect(spectrumRaster({ ...spectrum, magnitudes: [0, 0, 0, 0, 0] }, 1, 16000, defaultDisplay)[3]).toBe(0);
  expect([...spectrumRaster({ ...spectrum, magnitudes: [255, 255, 255, 255, 255] }, 1, 16000, defaultDisplay)]).toEqual([...roseus[255], 255]);
});
it("keeps silence transparent even with maximum gain and high-frequency boost", () => {
  const pixels = spectrumRaster({ ...spectrum, floorDb: -160, magnitudes: [0, 0, 0, 0, 0] }, 16, 192000,
    { ...defaultDisplay, spectrumGain: 40, frequencyGain: 60, maxFrequency: 96000, dynamicRange: 100 });
  expect(Array.from(pixels).filter((_, index) => index % 4 === 3).every(alpha => alpha === 0)).toBe(true);
});
it("places Mel frequencies on the same ruler and raster coordinates", () => {
  // 700 Hz is half of 2100 Hz on a Mel scale starting at zero: ln(2) / ln(4).
  expect(frequencyAt(0.5, 2100, "mel")).toBeCloseTo(700, 8);
  expect(frequencyFraction(700, 2100, "mel")).toBeCloseTo(0.5, 8);
  expect(frequencyAt(0, 24000, "mel", 100, 8000)).toBeCloseTo(8000);
  expect(frequencyAt(1, 24000, "mel", 100, 8000)).toBeCloseTo(100);
  expect(frequencyAt(0, 4000, "mel", 0, 20000)).toBeCloseTo(4000);
});
it("does not duplicate frequency bins across rows when reducing a linear spectrum", () => {
  const ranges = Array.from({ length: 4 }, (_, y) => spectrumRowBins(y, 4, 32, 16000, "linear"));
  for (const bin of [1, 4, 7, 10, 15]) expect(ranges.filter(([a, b]) => a <= bin && bin < b)).toHaveLength(1);
});
it("applies high boost relative to 1 kHz without changing the source", () => {
  const s = { ...spectrum, fftSize: 16, bins: 9, magnitudes: Array(9).fill(195) };
  const base = spectrumRaster(s, 1, 16000, { ...defaultDisplay, minFrequency: 1000, maxFrequency: 1100 });
  const boost = spectrumRaster(s, 1, 16000, { ...defaultDisplay, minFrequency: 1000, maxFrequency: 1100, frequencyGain: 20 });
  expect([...boost]).toEqual([...base]);
  const high = spectrumRaster(s, 1, 16000, { ...defaultDisplay, minFrequency: 7000, maxFrequency: 7100, frequencyGain: 20 });
  expect(high[0]).toBeGreaterThan(base[0]);
});

it("colors multicolumn quantized values identically for aligned and unaligned RGBA buffers", () => {
  const columns = 7, height = 25, bins = 65;
  const source = { ...spectrum, columns, bins, fftSize: 128, floorDb: -160,
    magnitudes: Uint8Array.from({ length: columns * bins }, (_, i) => (37 * i) % 256) };
  for (const frequencyScale of ["linear", "mel"] as const) {
    const settings = { ...defaultDisplay, frequencyScale, spectrumGain: 35 };
    const reference = new Uint8ClampedArray(new ArrayBuffer(1 + columns * height * 4), 1);
    spectrumRaster(source, height, 16000, settings, roseus, reference);
    expect(spectrumRaster(source, height, 16000, settings)).toEqual(reference);
  }
});
