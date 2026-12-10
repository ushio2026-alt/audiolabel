import { axisDivisions, axisTickGap } from "./axis-ticks";
import { fractionAt, type Range } from "./model";
export const fftWindowSizes = [256, 512, 1024, 2048, 4096, 8192, 16384] as const;
export type DisplaySettings = {
  channelDividerColor: string | null;
  viewDividerColor: string | null;
  channelDividerWidth: number;
  viewDividerWidth: number;
  playheadColor: string | null;
  selectionBoundaryColor: string | null;
  referenceLineColor: string | null;
  fftSize: (typeof fftWindowSizes)[number];
  waveColor: "green" | "cyan" | "purple" | "amber";
  frequencyScale: "linear" | "log" | "mel";
  minFrequency: number;
  maxFrequency: number;
  spectrumGain: number;
  frequencyGain: number;
  zeroPadding: 1 | 2;
  palette: "fire" | "violet" | "gray" | "gray-reversed" | "roseus";
  amplitudeScale: "linear" | "db";
  waveBackground: string | null;
  spectrumBackground: string | null;
  waveGrid: boolean;
  spectrumGrid: boolean;
  waveGridColor: string | null;
  spectrumGridColor: string | null;
  dynamicRange: 60 | 80 | 100;
};
// null keeps the curated default; explicit user colors always take precedence.
export const canvasColorTokens = {
  channelDividerColor: "--audio-channel-divider",
  viewDividerColor: "--audio-view-divider",
  playheadColor: "--playhead",
  selectionBoundaryColor: "--accent",
  referenceLineColor: "--reference-line",
  waveBackground: "--wave-background",
  waveGridColor: "--wave-grid",
  spectrumBackground: "--spectrum-background",
  spectrumGridColor: "--spectrum-grid",
} as const;
export const defaultDisplay: DisplaySettings = {
  channelDividerColor: null,
  viewDividerColor: null,
  channelDividerWidth: 1,
  viewDividerWidth: 1,
  playheadColor: null,
  selectionBoundaryColor: null,
  referenceLineColor: null,
  amplitudeScale: "linear",
  waveBackground: null,
  spectrumBackground: null,
  waveGrid: true,
  spectrumGrid: false,
  waveGridColor: null,
  spectrumGridColor: null,
  fftSize: 4096,
  waveColor: "green",
  frequencyScale: "mel",
  minFrequency: 0,
  maxFrequency: 20000,
  spectrumGain: 20,
  frequencyGain: 0,
  zeroPadding: 2,
  palette: "roseus",
  dynamicRange: 80,
};
export const timeTickSteps = [0, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60] as const;
export type TimeDisplay = {
  format: "seconds" | "clock" | "milliseconds";
  precision: "auto" | "3" | "6";
  tickStep?: number;
};
export const defaultTimeDisplay: TimeDisplay = {
  format: "seconds",
  precision: "3",
  tickStep: 0,
};
export function formatTime(time: number, settings: TimeDisplay, automatic = 3) {
  if (!Number.isFinite(time)) return "—";
  const digits =
    settings.precision === "auto" ? automatic : Number(settings.precision);
  const units = 10 ** digits;
  const value = Math.round(Math.max(0, time) * units);
  if (settings.format === "seconds") return (value / units).toFixed(digits);
  if (settings.format === "milliseconds")
    return ((value / units) * 1000).toFixed(Math.max(0, digits - 3));
  const seconds = Math.floor(value / units),
    h = Math.floor(seconds / 3600);
  return `${h ? `${h}:` : ""}${String(Math.floor(seconds / 60) % 60).padStart(h ? 2 : 1, "0")}:${String(seconds % 60).padStart(2, "0")}${digits ? `.${String(value % units).padStart(digits, "0")}` : ""}`;
}
export function frequencyAt(
  fraction: number,
  nyquist: number,
  scale: DisplaySettings["frequencyScale"],
  minimum = 0,
  maximum = nyquist,
) {
  const [low, high] = frequencyBounds(nyquist, scale, minimum, maximum);
  if (scale === "log") return low * (high / low) ** (1 - fraction);
  if (scale === "mel")
    return 700 * Math.expm1(Math.log1p(low / 700) + (1 - fraction) * (Math.log1p(high / 700) - Math.log1p(low / 700)));
  return low + (1 - fraction) * (high - low);
}
export function frequencyBounds(nyquist: number, scale: DisplaySettings["frequencyScale"], minimum = 0, maximum = nyquist): [number, number] {
  const high = Math.max(Number.EPSILON, Math.min(nyquist, maximum));
  const low = Math.max(scale === "log" ? Math.min(1, high / 100) : 0, minimum);
  return [low >= high ? high / 2 : low, high];
}
export function frequencyFraction(value: number, nyquist: number, scale: DisplaySettings["frequencyScale"], minimum = 0, maximum = nyquist) {
  const [low, high] = frequencyBounds(nyquist, scale, minimum, maximum);
  if (scale === "log") return 1 - Math.log(value / low) / Math.log(high / low);
  if (scale === "mel") return 1 - (Math.log1p(value / 700) - Math.log1p(low / 700)) / (Math.log1p(high / 700) - Math.log1p(low / 700));
  return 1 - (value - low) / (high - low);
}
export function frequencyTicks(
  nyquist: number,
  scale: DisplaySettings["frequencyScale"],
  pixels = 192,
  gap = axisTickGap,
  minimum = 0,
  maximum = nyquist,
) {
  const [low, high] = frequencyBounds(nyquist, scale, minimum, maximum);
  const divisions = axisDivisions(pixels, gap);
  const values =
    scale === "linear"
      ? Array.from(
          { length: divisions + 1 },
          (_, i) => high - i / divisions * (high - low),
        )
      : [
          ...new Set([
            high,
            ...Array.from({ length: 6 }, (_, exponent) =>
              [1, 2, 3, 5, 7].map((value) => value * 10 ** exponent),
            )
              .flat()
              .filter((value) => value < high && value > low)
              .sort((a, b) => b - a),
            low,
          ]),
        ];
  const ticks = values.map((value) => ({
    value,
    fraction: frequencyFraction(value, nyquist, scale, minimum, maximum),
    label:
      value >= 1000 ? `${+(value / 1000).toFixed(3)}k` : `${+value.toFixed(2)}`,
  }));
  // Always reserve space for BOTH endpoints before accepting an intermediate tick.
  let previous = -Infinity;
  return ticks.filter((tick, index) => {
    if (
      index === 0 ||
      index === ticks.length - 1 ||
      ((tick.fraction - previous) * pixels >= gap &&
        (1 - tick.fraction) * pixels >= gap)
    ) {
      previous = tick.fraction;
      return true;
    }
    return false;
  });
}
/** A bitmap pixel represents the interval around its true FFT center. */
export function spectrumExtent(
  firstCenter: number,
  step: number,
  columns: number,
  view: Range,
  width: number,
) {
  return {
    x: fractionAt(firstCenter - step / 2, view) * width,
    width: ((columns * step) / (view[1] - view[0])) * width,
  };
}

/** Preserve narrow-band energy when thousands of FFT bins collapse into a short panel. */
export function spectrumRowBins(
  row: number,
  height: number,
  fftSize: number,
  sampleRate: number,
  scale: DisplaySettings["frequencyScale"],
  minimum = 0,
  maximum = sampleRate / 2,
): [number, number] {
  const upper = frequencyAt(row / height, sampleRate / 2, scale, minimum, maximum);
  const lower = frequencyAt((row + 1) / height, sampleRate / 2, scale, minimum, maximum);
  const first = Math.min(fftSize / 2, Math.max(0, Math.round(lower * fftSize / sampleRate)));
  // Exclusive upper boundary prevents adjacent rows from widening a narrow peak.
  return [
    first,
    Math.max(first + 1, Math.min(fftSize / 2 + 1, Math.round(upper * fftSize / sampleRate))),
  ];
}
