import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { CustomIcon, type CustomIconValue } from "../workbench/FileStatusIcon";
import { MessageSquare, Tag, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Popover, Tooltip } from "../../components/ui/controls";
import { useInterfaceFont } from "../../components/ui/use-theme-color";
import { t, useLocale } from "../../lib/i18n";
import { formatTime, type TimeDisplay } from "./display-model";
import { fractionAt, type Range } from "./model";
import {
  layoutMarkers,
  markerLabel,
  markerTone,
  type Marker,
} from "./marker-layout";

const toneStyle = (m: Marker): CSSProperties =>
  ({
    "--marker": `var(--annotation-label-${markerTone(m.row, m.label)}-fg)`,
    "--marker-background": `var(--annotation-label-${markerTone(m.row, m.label)}-bg)`,
  }) as CSSProperties;
function MarkerIcon({
  marker,
  custom,
  selected,
}: {
  marker: Marker;
  custom?: CustomIconValue | null;
  selected: boolean;
}) {
  // A speech bubble denotes the spoken phrase; an unnamed annotation uses a tag.
  const Icon = (marker.label ?? markerLabel(marker.row)) ? MessageSquare : Tag;
  const fallback = (
    <Icon
      className="marker-semantic-icon"
      size={14}
      aria-hidden="true"
      fill={selected ? "currentColor" : "none"}
      data-selected={selected}
    />
  );
  return custom ? <CustomIcon value={custom} pixels={14} fallback={fallback} /> : fallback;
}
export const MarkerOverlay = memo(function MarkerOverlay({
  markers,
  markerIcon,
  view,
  width,
  selected,
  editableSelection = false,
  disabled,
  timeDisplay,
  onSelect,
  onEdit,
  onDelete,
}: {
  markers: Marker[];
  markerIcon?: CustomIconValue | null;
  view: Range;
  width: number;
  selected: number | null;
  editableSelection?: boolean;
  disabled: boolean;
  timeDisplay: TimeDisplay;
  onSelect: (index: number) => void;
  onEdit: (index: number) => void;
  onDelete: (index: number) => void;
}) {
  useLocale();
  const font = useInterfaceFont(".marker-label");
  const [open, setOpen] = useState(false),
    [page, setPage] = useState(0);
  const fallback = t("标注");
  const layout = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d");
    if (context) context.font = font;
    return layoutMarkers(
      markers,
      view,
      width,
      selected,
      (text) => context?.measureText(text).width ?? text.length * 13,
      fallback,
    );
  }, [markers, view, width, selected, font, fallback]);
  const pages = Math.max(1, Math.ceil(layout.hidden.length / 50));
  useEffect(() => {
    setPage(0);
  }, [markers, view]);
  useEffect(() => {
    setPage((p) => Math.min(p, pages - 1));
    if (!layout.hidden.length) setOpen(false);
  }, [pages, layout.hidden.length]);
  const label = (m: Marker) => (m.label ?? markerLabel(m.row)) || fallback;
  const times = (m: Marker) =>
    `${formatTime(Number(m.row.start_sec), timeDisplay)} – ${formatTime(Number(m.row.end_sec), timeDisplay)}`;
  return (
    <div
      className="marker-overlay"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {layout.boundaries.filter(m => !editableSelection || m.index !== selected).map((m) => {
        const left = Math.max(0, fractionAt(Number(m.row.start_sec), view)),
          right = Math.min(1, fractionAt(Number(m.row.end_sec), view));
        return (
          <div
            key={m.index}
            className={`range-marker ${selected === m.index ? "selected" : ""}`}
            style={{
              ...toneStyle(m),
              left: `${left * 100}%`,
              width: `${Math.max(0, right - left) * 100}%`,
            }}
          />
        );
      })}
      <svg
        className="marker-connectors"
        width="100%"
        height="42"
        aria-hidden="true"
      >
        {layout.labels.map((m) => (
          <path
            key={m.index}
            d={`M ${Math.max(m.left + 8, Math.min(m.anchor, m.left + m.width - 8))} 34 L ${m.anchor} 42`}
            style={toneStyle(m)}
          />
        ))}
      </svg>
      {layout.labels.map((m) => (
        <div
          key={m.index}
          className="marker-chip"
          style={{ ...toneStyle(m), left: m.left, width: m.width }}
        >
          <Tooltip
            content={
              <>
                {label(m)}
                <br />
                {times(m)}
              </>
            }
          >
            <Button
              variant="ghost"
              size="small"
              className="marker-label"
              disabled={disabled}
              aria-pressed={selected === m.index}
              aria-label={`${t("选择标注 {0}", [m.index + 1])}：${label(m)}`}
              onClick={e => { if (e.detail < 2) onSelect(m.index); }}
              onDoubleClick={() => onEdit(m.index)}
            >
              <MarkerIcon custom={markerIcon} marker={m} selected={selected === m.index} />
              <span>{label(m)}</span>
            </Button>
          </Tooltip>
          <IconButton
            className="marker-remove"
            label={`${t("删除标注 {0}", [m.index + 1])}：${label(m)}`}
            disabled={disabled}
            onClick={() => onDelete(m.index)}
          >
            <X size={12} />
          </IconButton>
        </div>
      ))}
      {layout.hidden.length > 0 && (
        <div className="marker-overflow-trigger">
          <Popover
            className="marker-overflow-popover"
            label={t("其他标注（{0}）", [layout.hidden.length])}
            trigger={`+${layout.hidden.length}`}
            open={open}
            onOpenChange={(v) => {
              setOpen(v);
              setPage(0);
            }}
          >
            <div className="marker-overflow-list">
              <div className="marker-overflow-heading">
                {t("其他标注（{0}）", [layout.hidden.length])}
              </div>
              {layout.hidden.slice(page * 50, (page + 1) * 50).map((m) => (
                <div
                  key={m.index}
                  className="marker-overflow-row"
                  style={toneStyle(m)}
                >
                  <Button
                    variant="ghost"
                    className="marker-overflow-item"
                    aria-pressed={selected === m.index}
                    disabled={disabled}
                    aria-label={`${t("选择标注 {0}", [m.index + 1])}：${label(m)}`}
                    onClick={() => {
                      onSelect(m.index);
                      setOpen(false);
                    }}
                  >
                    <MarkerIcon custom={markerIcon} marker={m} selected={selected === m.index} />
                    <span>{label(m)}</span>
                    <small>{times(m)}</small>
                  </Button>
                  <IconButton
                    className="marker-overflow-remove"
                    label={`${t("删除标注 {0}", [m.index + 1])}：${label(m)}`}
                    disabled={disabled}
                    onClick={() => {
                      setOpen(false);
                      onDelete(m.index);
                    }}
                  >
                    <X size={12} />
                  </IconButton>
                </div>
              ))}
              {pages > 1 && (
                <div className="marker-overflow-pagination">
                  <Button
                    variant="ghost"
                    size="small"
                    disabled={!page}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    {t("上一页")}
                  </Button>
                  <span>
                    {page + 1} / {pages}
                  </span>
                  <Button
                    variant="ghost"
                    size="small"
                    disabled={page >= pages - 1}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    {t("下一页")}
                  </Button>
                </div>
              )}
            </div>
          </Popover>
        </div>
      )}
    </div>
  );
});
