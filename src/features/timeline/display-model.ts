import { fractionAt, type Range } from "./model";
export type DisplaySettings = {
  fftSize: 1024 | 2048 | 4096 | 8192;
  waveColor: "green" | "cyan" | "purple" | "amber";
  frequencyScale: "linear" | "log";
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
export const defaultDisplay: DisplaySettings = {
  amplitudeScale: "linear",
  waveBackground: null,
  spectrumBackground: null,
  waveGrid: true,
  spectrumGrid: true,
  waveGridColor: null,
  spectrumGridColor: null,
  fftSize: 4096,
  waveColor: "green",
  frequencyScale: "linear",
  palette: "fire",
  dynamicRange: 80,
};
export type TimeDisplay = {
  format: "seconds" | "clock" | "milliseconds";
  precision: "auto" | "3" | "6";
};
export const defaultTimeDisplay: TimeDisplay = {
  format: "clock",
  precision: "3",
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
) {
  const low = Math.min(20, nyquist / 100);
  return scale === "linear"
    ? (1 - fraction) * nyquist
    : low * (nyquist / low) ** (1 - fraction);
}
export function frequencyTicks(
  nyquist: number,
  scale: DisplaySettings["frequencyScale"],
) {
  const low = Math.min(20, nyquist / 100);
  const values =
    scale === "linear"
      ? [nyquist, nyquist * 0.75, nyquist * 0.5, nyquist * 0.25, 0]
      : [
          ...new Set([
            nyquist,
            ...[20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20].filter(
              (v) => v < nyquist && v >= low,
            ),
            low,
          ]),
        ];
  return values.map((value) => ({
    value,
    fraction:
      scale === "linear"
        ? 1 - value / nyquist
        : 1 - Math.log(value / low) / Math.log(nyquist / low),
    label:
      value >= 1000 ? `${+(value / 1000).toFixed(1)}k` : `${Math.round(value)}`,
  }));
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
): [number, number] {
  const upper = frequencyAt(row / height, sampleRate / 2, scale);
  const lower = frequencyAt((row + 1) / height, sampleRate / 2, scale);
  return [
    Math.max(0, Math.floor((lower * fftSize) / sampleRate)),
    Math.min(fftSize / 2, Math.ceil((upper * fftSize) / sampleRate)),
  ];
}
