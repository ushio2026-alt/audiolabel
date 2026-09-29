import type { Row } from "../../lib/contracts";
import type { Range } from "./model";
import type { ReferenceLine } from "./reference-lines";

/** Use the nearest enabled target within six CSS pixels, then align to a source sample. */
export function snapSelectionTime(
  time: number,
  view: Range,
  pixels: number,
  sampleRate: number,
  targets: { rows: readonly Row[]; references: readonly ReferenceLine[] },
) {
  let result = time;
  let nearest = pixels > 0 ? ((view[1] - view[0]) * 6) / pixels : 0;
  const consider = (edge: number) => {
    const distance = Math.abs(edge - time);
    if (Number.isFinite(edge) && distance < nearest) {
      nearest = distance;
      result = edge;
    }
  };
  // Reference lines win exact ties; both target kinds otherwise compete by distance.
  for (const line of targets.references) consider(line.time);
  for (const row of targets.rows) {
    consider(Number(row.start_sec));
    consider(Number(row.end_sec));
  }
  return Math.round(result * sampleRate) / sampleRate;
}
