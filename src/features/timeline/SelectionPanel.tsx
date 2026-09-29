import { t } from "../../lib/i18n";
import { useEffect, useState, useRef } from "react";
import { Input } from "../../components/ui/controls";
import { parseTime, type Range } from "./model";
import {
  formatTime,
  defaultTimeDisplay,
  type TimeDisplay,
} from "./display-model";
export function SelectionPanel({
  selection,
  view,
  onSelection,
  disabled,
  timeDisplay = defaultTimeDisplay,
}: {
  timeDisplay?: TimeDisplay;
  selection: Range;
  view: Range;
  onSelection: (v: Range) => void;
  disabled: boolean;
}) {
  const clockText = (v: number) => formatTime(v, timeDisplay);
  return (
    <section className="panel selection-panel" aria-label={t("选区与视图")}>
      <span className="selection-label">{t("选区")}</span>
      {selection.map((v, i) => (
        <label key={i}>
          {i ? t("终点") : t("起点")}
          <TimeInput
            label={i ? t("选区终点") : t("选区起点")}
            value={v}
            timeDisplay={timeDisplay}
            disabled={disabled}
            onChange={(next) =>
              onSelection(i ? [selection[0], next] : [next, selection[1]])
            }
          />
        </label>
      ))}
      <span className="selection-length">
        {t("时长")}
        <output>{clockText(selection[1] - selection[0])}</output>
      </span>
      <span className="view-readout">
        {t("视图")} {clockText(view[0])} — {clockText(view[1])}
      </span>
    </section>
  );
}
function TimeInput({
  value,
  label,
  disabled,
  onChange,
  timeDisplay,
}: {
  timeDisplay: TimeDisplay;
  value: number;
  label: string;
  disabled: boolean;
  onChange: (v: number) => void;
}) {
  const clockText = (v: number) => formatTime(v, timeDisplay);
  const dirty = useRef(false);
  const [text, setText] = useState(clockText(value));
  useEffect(() => {
    setText(clockText(value));
    dirty.current = false;
  }, [value, timeDisplay]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    const next =
      parseTime(text) / (timeDisplay.format === "milliseconds" ? 1000 : 1);
    if (Number.isFinite(next)) {
      onChange(next);
    }
    setText(clockText(value));
  };
  return (
    <Input
      aria-label={label}
      value={text}
      disabled={disabled}
      onChange={(e) => {
        dirty.current = true;
        setText(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          dirty.current = false;
          setText(clockText(value));
        }
      }}
    />
  );
}
