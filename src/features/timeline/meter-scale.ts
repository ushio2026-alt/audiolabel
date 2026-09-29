/** Logarithmic display floor; silence is explicitly labelled minus infinity. */
export function meterFraction(amplitude: number) {
  return amplitude > 0
    ? Math.min(1, Math.max(0, 1 + (20 * Math.log10(amplitude)) / 60))
    : 0;
}
export function meterTicks(height: number, gap = 24) {
  const step =
    [3, 6, 12, 20, 30, 60].find((step) => (height * step) / 60 >= gap) ?? 60;
  return [
    ...Array.from({ length: 60 / step }, (_, i) => ({
      label: String(-i * step),
      fraction: (i * step) / 60,
    })),
    { label: "−∞", fraction: 1 },
  ];
}
