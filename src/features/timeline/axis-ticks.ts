export const axisTickGap = 24;
/** Bounded power-of-two subdivisions keep legible labels, including enlarged interface fonts. */
export function axisDivisions(pixels: number, gap = axisTickGap) {
  return (
    2 **
    Math.max(0, Math.min(6, Math.floor(Math.log2(Math.max(1, pixels / gap)))))
  );
}
export type AxisTick = { fraction: number; label: string };
