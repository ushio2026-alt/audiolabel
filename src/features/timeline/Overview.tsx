import { t } from "../../lib/i18n";
import { useMemo, useRef } from "react";
import { Maximize, Menu } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Popover, Slider } from "../../components/ui/controls";
import type { AudioSnapshot } from "../../lib/contracts";
import { constrainView, type Range } from "./model";
export function Overview({
  audio,
  view,
  onChange,
  selection,
  position,
}: {
  audio: AudioSnapshot;
  view: Range;
  onChange: (view: Range) => void;
  selection: Range;
  position: number;
}) {
  const host = useRef<HTMLDivElement>(null),
    anchor = useRef<{
      x: number;
      view: Range;
    } | null>(null);
  const shift = (delta: number, range = view) =>
    onChange(constrainView(range[0] + delta, range[1] + delta, audio.duration));
  const peakPath = useMemo(
    () =>
      audio.peaks
        .filter(
          (_, i) => i % Math.max(1, Math.floor(audio.peaks.length / 500)) === 0,
        )
        .map(
          ([lo, hi], i, a) =>
            `M${(i / a.length) * 1000},${15 - hi * 13}V${15 - lo * 13}`,
        )
        .join(""),
    [audio.peaks],
  );
  return (
    <div className="overview">
      <span aria-hidden="true" />
      <div ref={host} className="overview-track">
        <svg
          viewBox="0 0 1000 30"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={peakPath} />
        </svg>
        <Slider
          label={t("可视范围")}
          min={0}
          max={audio.duration}
          step={Math.max(1 / audio.sampleRate, audio.duration / 5000)}
          value={view}
          onChange={(v) => onChange(constrainView(v[0], v[1], audio.duration))}
        />
        <Button
          variant="ghost"
          className="overview-window"
          aria-label={t("拖动概览视窗，方向键平移")}
          style={{
            left: `${(view[0] / audio.duration) * 100}%`,
            width: `${((view[1] - view[0]) / audio.duration) * 100}%`,
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            anchor.current = { x: e.clientX, view };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (anchor.current && host.current)
              shift(
                ((e.clientX - anchor.current.x) / host.current.clientWidth) *
                  audio.duration,
                anchor.current.view,
              );
          }}
          onPointerUp={() => {
            anchor.current = null;
          }}
          onPointerCancel={() => {
            anchor.current = null;
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              shift(
                (view[1] - view[0]) * 0.1 * (e.key === "ArrowLeft" ? -1 : 1),
              );
            }
          }}
        />
      </div>
      <div className="overview-actions">
        <IconButton
          label={t("概览适配全长")}
          onClick={() => onChange([0, audio.duration])}
        >
          <Maximize size={14} />
        </IconButton>
        <Popover label={t("导航视图菜单")} trigger={<Menu size={13} />}>
          <div className="popover-actions">
            <Button
              variant="ghost"
              onClick={() => onChange([0, audio.duration])}
            >
              {t("显示完整音频")}
            </Button>
            <Button
              variant="ghost"
              disabled={selection[1] <= selection[0]}
              onClick={() =>
                onChange(constrainView(...selection, audio.duration))
              }
            >
              {t("缩放到选区")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => shift(position - (view[0] + view[1]) / 2)}
            >
              {t("居中播放头")}
            </Button>
          </div>
        </Popover>
      </div>
    </div>
  );
}
