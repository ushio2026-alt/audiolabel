import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Calendar } from "./calendar";
import { calendarDate, calendarValue } from "./calendar-date";
import { Button } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { t } from "../../lib/i18n";
export type CalendarRange = { from: string; to: string };
export type DateWindow = { startMs: number; endMs: number };
/** Inclusive calendar days, converted using local midnight (including DST transitions). */
export function dateWindow(range?: CalendarRange): DateWindow | undefined {
  if (!range) return undefined;
  const start = calendarDate(range.from), end = calendarDate(range.to);
  if (!start || !end || start > end) return undefined;
  end.setDate(end.getDate() + 1);
  return { startMs: start.getTime(), endMs: end.getTime() };
}
export function matchesDate(timestamp: number | null | undefined, range?: CalendarRange) {
  if (!range) return true;
  const window = dateWindow(range);
  return timestamp != null && !!window && timestamp >= window.startMs && timestamp < window.endMs;
}
export function rangeLabel(range?: CalendarRange) {
  return range ? range.from === range.to ? range.from : `${range.from} – ${range.to}` : t("不限日期");
}
export function DateRangeCalendar({ value, onChange, description = true }: { value?: CalendarRange; onChange: (value?: CalendarRange) => void; description?: boolean }) {
  const [draft, setDraft] = useState<{ from: Date; to?: Date } | undefined>(() => value ? { from: calendarDate(value.from)!, to: calendarDate(value.to) } : undefined);
  return <div className="date-range-calendar">
    {description && <p>{t("按标注文件最后修改日期筛选")}</p>}
    <Calendar mode="range" selected={draft} defaultMonth={draft?.from}
      onSelect={range => setDraft(range?.from ? { from: range.from, to: range.to } : undefined)} />
    <div className="date-range-actions">
      <Button size="small" variant="ghost" onClick={() => onChange(undefined)}>{t("清除")}</Button>
      <Button size="small" disabled={!draft?.from} onClick={() => draft && onChange({ from: calendarValue(draft.from), to: calendarValue(draft.to ?? draft.from) })}>{t("应用")}</Button>
    </div>
  </div>;
}
export function DateRangeFilter({ value, onChange }: { value?: CalendarRange; onChange: (value?: CalendarRange) => void }) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button size="small" variant="outline" className="date-range-trigger" aria-label={t("标注日期筛选")}><CalendarDays size={14} />{rangeLabel(value)}</Button></PopoverTrigger>
    <PopoverContent className="date-range-popover"><DateRangeCalendar key={JSON.stringify(value)} value={value} onChange={next => { onChange(next); setOpen(false); }} /></PopoverContent>
  </Popover>;
}
