import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Button } from "../../components/ui/button";
import { Tooltip } from "../../components/ui/controls";
import { t, getLocale } from "../../lib/i18n";
import type { StatisticsGroup } from "./statistics-session";
import {
  chartData,
  sectorPath,
  type ChartEntry,
  type ChartMetric,
  type ChartMode,
} from "./chart-model";

export function StatisticsChart({
  groups,
  mode,
  metric,
  name,
  selected,
  disabled,
  onChoose,
  onViewAll,
}: {
  groups: StatisticsGroup[];
  mode: ChartMode;
  metric: ChartMetric;
  name: (group: StatisticsGroup) => string;
  selected?: StatisticsGroup;
  disabled: boolean;
  onChoose: (group: StatisticsGroup) => void;
  onViewAll: () => void;
}) {
  const data = useMemo(
    () => chartData(groups, metric, mode),
    [groups, metric, mode],
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<string | null>(null);
  useEffect(() => { setHovered(null); setTooltip(null); }, [data]);
  // Adjacent SVG sectors can fall inside the previous tooltip's hover corridor.
  // Give the newly entered mark ownership while retaining Radix focus/Escape and
  // hoverable-content behavior. Marks and legend buttons are distinct triggers.
  const tooltipProps = (key: string) => ({
    open: tooltip === key,
    onOpenChange: (open: boolean) => setTooltip(current => open ? key : current === key ? null : current),
  });
  const selectedKey = selected ? JSON.stringify(selected.values) : null;
  const label = (entry: ChartEntry) =>
    entry.group ? name(entry.group) : t("其他（{0} 组）", [entry.otherGroups]);
  const percentage = (entry: ChartEntry) =>
    entry.share < 0.001 ? "<0.1%" : `${(entry.share * 100).toFixed(1)}%`;
  const choose = (entry: ChartEntry) => {
    if (!disabled) {
      if (entry.group) onChoose(entry.group);
      else onViewAll();
    }
  };
  const details = (entry: ChartEntry) => (
    <div className="statistics-chart-tooltip">
      <strong>{label(entry)}</strong>
      <span>
        {t(metric === "rows" ? "标注条数" : "文件数")}：
        {entry.value.toLocaleString()} · {percentage(entry)}
      </span>
      {entry.group ? (
        <span>{t("点击筛选匹配文件")}</span>
      ) : (
        <span>{t("点击表格查看全部组合")}</span>
      )}
    </div>
  );
  const events = (entry: ChartEntry) => ({
    role: "button",
    tabIndex: disabled ? -1 : 0,
    "aria-label": `${label(entry)}: ${entry.value}, ${percentage(entry)}`,
    "aria-disabled": disabled,
    "aria-pressed": selectedKey === entry.key,
    "data-active": hovered === entry.key || selectedKey === entry.key,
    "data-dimmed": !!hovered && hovered !== entry.key,
    onPointerEnter: () => { setHovered(entry.key); setTooltip(`mark:${entry.key}`); },
    onPointerLeave: () => setHovered(null),
    onFocus: () => setHovered(entry.key),
    onBlur: () => setHovered(null),
    onClick: () => choose(entry),
    onKeyDown: (e: KeyboardEvent<SVGElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        choose(entry);
      }
    },
  });
  if (!data.total)
    return (
      <div className="empty-state compact">{t("没有符合条件的已保存标注")}</div>
    );
  let angle = -Math.PI / 2;
  const max = Math.max(...data.entries.map((e) => e.value));
  const scale = Math.max(1, Math.ceil(max / 4)) * 4;
  return (
    <div className="statistics-chart" data-mode={mode}>
      <p className="statistics-chart-caption">
        {t(
          mode === "column"
            ? metric === "rows"
              ? "标注条数"
              : "文件数"
            : metric === "rows"
              ? "标注条数占比"
              : "分组文件计数占比",
        )}
      </p>
      <div className="statistics-chart-plot-region">
        {mode === "column" ? (
          <svg
            className="statistics-chart-plot"
            viewBox="0 0 360 260"
            role="group"
            aria-label={t("柱状图")}
          >
            {[0, 1, 2, 3, 4].map((step) => (
              <g
                key={step}
                className="statistics-chart-axis"
                aria-hidden="true"
              >
                <line
                  x1="40"
                  x2="350"
                  y1={220 - step * 48}
                  y2={220 - step * 48}
                />
                <text x="34" y={224 - step * 48} textAnchor="end">
                  {((scale * step) / 4).toLocaleString(getLocale(), {
                    notation: "compact",
                    maximumFractionDigits: 1,
                  })}
                </text>
              </g>
            ))}
            {data.entries.map((entry, i) => {
              const width = 300 / data.entries.length,
                x = 45 + i * width,
                height = (entry.value / scale) * 192;
              return (
                <g key={entry.key}>
                  <Tooltip content={details(entry)} {...tooltipProps(`mark:${entry.key}`)}>
                    <rect
                      {...events(entry)}
                      className="statistics-chart-mark"
                      fill={`var(--chart-${entry.color})`}
                      x={x + width * 0.15}
                      y={220 - height}
                      width={width * 0.7}
                      height={height}
                      rx="3"
                    />
                  </Tooltip>
                  <text
                    aria-hidden="true"
                    className="statistics-chart-index"
                    x={x + width / 2}
                    y="241"
                    textAnchor="middle"
                  >
                    {i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          <svg
            className="statistics-chart-plot"
            viewBox="0 0 240 240"
            role="group"
            aria-label={t(mode === "pie" ? "饼图" : "环形图")}
          >
            {data.entries.map((entry) => {
              const start = angle,
                end = angle + entry.share * Math.PI * 2;
              angle = end;
              const mid = (start + end) / 2,
                radius = mode === "donut" ? 79 : 65;
              return (
                <g key={entry.key}>
                  <Tooltip content={details(entry)} {...tooltipProps(`mark:${entry.key}`)}>
                    <path
                      {...events(entry)}
                      className="statistics-chart-mark"
                      fill={`var(--chart-${entry.color})`}
                      fillRule="evenodd"
                      d={sectorPath(start, end, mode === "donut" ? 56 : 0)}
                    />
                  </Tooltip>
                  {entry.share >= 0.08 && (
                    <text
                      aria-hidden="true"
                      className="statistics-chart-percentage"
                      x={120 + Math.cos(mid) * radius}
                      y={124 + Math.sin(mid) * radius}
                      textAnchor="middle"
                    >
                      {Math.round(entry.share * 100)}%
                    </text>
                  )}
                </g>
              );
            })}
            {mode === "donut" && (
              <g aria-hidden="true" className="statistics-chart-total">
                <text x="120" y="118" textAnchor="middle">
                  {data.total.toLocaleString()}
                </text>
                <text x="120" y="139" textAnchor="middle">
                  {t("计数合计")}
                </text>
              </g>
            )}
          </svg>
        )}
      </div>
      <div className="statistics-chart-legend" aria-label={t("图例")}>
        {data.entries.map((entry, i) => (
          <Tooltip content={details(entry)} key={entry.key} {...tooltipProps(`legend:${entry.key}`)}>
            <Button
              variant="ghost"
              className="statistics-legend-item"
              disabled={disabled}
              aria-pressed={selectedKey === entry.key}
              onPointerEnter={() => { setHovered(entry.key); setTooltip(`legend:${entry.key}`); }}
              onPointerLeave={() => setHovered(null)}
              onFocus={() => setHovered(entry.key)}
              onBlur={() => setHovered(null)}
              onClick={() => choose(entry)}
            >
              <span
                className="statistics-chart-swatch"
                style={{ background: `var(--chart-${entry.color})` }}
              />
              <span className="statistics-legend-name">
                {mode === "column" && `${i + 1}. `}
                {label(entry)}
              </span>
              <span className="statistics-legend-value">
                {entry.value.toLocaleString()}
                <small>{percentage(entry)}</small>
              </span>
            </Button>
          </Tooltip>
        ))}
      </div>
      {data.omitted > 0 && (
        <p className="statistics-note">
          {t("仅显示前 12 组，其余 {0} 组可在表格查看。", [data.omitted])}
        </p>
      )}
      {metric === "files" && (
        <p className="statistics-note">
          {t("占比分母为各组文件数之和，同一文件可能重复计入。")}
        </p>
      )}
    </div>
  );
}
