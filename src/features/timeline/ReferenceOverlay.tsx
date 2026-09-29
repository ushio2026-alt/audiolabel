import { memo, useMemo } from "react";
import { t } from "../../lib/i18n";
import { fractionAt, type Range } from "./model";
import { formatReferenceGap, referenceGaps, type ReferenceLine, type ReferenceSettings } from "./reference-lines";

export const ReferenceOverlay = memo(function ReferenceOverlay({ lines, view, selection, unit, sampleRate, armed }: {
  lines: readonly ReferenceLine[]; view: Range; selection: Range; unit: ReferenceSettings["unit"]; sampleRate: number; armed: boolean;
}) {
  const gaps = useMemo(() => referenceGaps(selection, lines), [selection, lines]);
  const unitText = unit === "milliseconds" ? "ms" : unit === "seconds" ? "s" : t("采样点");
  return <>
    {lines.filter((line) => line.time >= view[0] && line.time <= view[1]).map((line) => <div key={line.id}
      className="reference-line" style={{ left: line.time === view[1] ? "calc(100% - 1px)" : `${fractionAt(line.time, view) * 100}%` }}
      aria-label={t("分隔线 {0}：{1} s", [line.id, line.time])}>
      <span>#{line.id}</span>
    </div>)}
    <div className="reference-measurements" aria-label={t("选区边界间隔")}>
      {gaps.map((gap) => {
        const fraction = Math.max(0, Math.min(1, fractionAt(gap.time, view)));
        return <span key={gap.edge} className={`reference-gap reference-gap-${gap.edge}`}
          style={{ left: `${fraction * 100}%`, transform: fraction > 0.5 ? "translateX(-100%)" : undefined }}>
          {t(gap.edge === "start" ? "起点" : "终点")} · #{gap.line.id} · {formatReferenceGap(gap.distance, unit, sampleRate)} {unitText}
        </span>;
      })}
    </div>
    {armed && <div className="reference-placement-hint" role="status">{t("点击绘制区域放置分隔线；Esc 取消")}</div>}
  </>;
});
