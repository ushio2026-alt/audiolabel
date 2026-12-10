import type { Analysis } from "./contracts";
/** Decode bounded display data. Spectrum views share the IPC buffer without a number[] copy. */
export function decodeAnalysis(buffer: ArrayBuffer): Analysis {
  const invalid = () => new Error("音频分析数据无效，请重试");
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 8 || buffer.byteLength > 40 * 1024 * 1024 + 8) throw invalid();
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (bytes[0] !== 65 || bytes[1] !== 76 || bytes[2] !== 83 || bytes[3] !== 49) throw invalid();
  const length = view.getUint32(4, true);
  if (length > 8 * 1024 * 1024 || length + 8 > bytes.length) throw invalid();
  let result: Analysis;
  try { result = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))); }
  catch { throw invalid(); }
  let offset = 8 + length, tracks = 0;
  const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const read = (value: Analysis, depth: number) => {
    if (!value || typeof value !== "object" || depth > 1 || ++tracks > 33 || !finite(value.start) || !finite(value.end) || value.end <= value.start || !Array.isArray(value.peaks) || value.peaks.length > 4096) throw invalid();
    if (value.peaks.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(finite))) throw invalid();
    const spectrum = value.spectrum;
    if (spectrum) {
      const {columns, bins, fftSize, firstCenter, frameStep, floorDb, ceilingDb} = spectrum;
      if (!Number.isInteger(columns) || columns < 1 || columns > 4096 || !Number.isInteger(bins) || bins < 1 || bins > 16385 || !Number.isInteger(fftSize) || bins !== fftSize / 2 + 1 || !finite(firstCenter) || !finite(frameStep) || frameStep <= 0 || !finite(floorDb) || !finite(ceilingDb) || floorDb >= ceilingDb) throw invalid();
      const count = columns * bins;
      if (offset + count > bytes.length) throw invalid();
      spectrum.magnitudes = bytes.subarray(offset, offset + count);
      offset += count;
    }
    if (value.channelAnalyses !== undefined) {
      if (!Array.isArray(value.channelAnalyses) || value.channelAnalyses.length > 32) throw invalid();
      value.channelAnalyses.forEach(child => read(child, depth + 1));
    }
  };
  read(result, 0);
  if (offset !== bytes.length || offset - 8 - length > 32 * 1024 * 1024) throw invalid();
  return result;
}
