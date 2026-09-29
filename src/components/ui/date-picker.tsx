import { lazy, Suspense, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Spinner } from "./spinner";
import { Button } from "./button";
import { Input } from "./controls";
import { Popover, PopoverTrigger, PopoverContent } from "./popover";
import { calendarDate, calendarValue } from "./calendar-date";
import { t, useLocale } from "../../lib/i18n";

const Calendar = lazy(() =>
  import("./calendar").then((module) => ({ default: module.Calendar })),
);

export function DatePicker({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const selected = calendarDate(value);
  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="date-picker-trigger"
          disabled={disabled}
          aria-label={label}
        >
          <CalendarDays size={15} aria-hidden="true" />
          <span>
            {selected
              ? selected.toLocaleDateString(locale, {
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                })
              : t("选择日期")}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="date-picker-content" aria-label={label}>
        <Suspense
          fallback={
            <div className="calendar-loading" role="status">
              <Spinner />
              {t("正在加载日历…")}
            </div>
          }
        >
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            autoFocus
            onSelect={(date) => {
              onChange(date ? calendarValue(date) : "");
              setOpen(false);
            }}
          />
        </Suspense>
        <div className="date-picker-actions">
          <Button
            variant="ghost"
            size="small"
            onClick={() => {
              onChange(calendarValue(new Date()));
              setOpen(false);
            }}
          >
            {t("今天")}
          </Button>
          <Button
            variant="ghost"
            size="small"
            disabled={!value}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            {t("清除日期")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
/** DatePicker plus a shared time Input, following the shadcn date/time composition. */
export function DateTimePicker({
  label,
  value,
  onChange,
  defaultTime = "00:00:00",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  defaultTime?: string;
}) {
  const [date = "", time = defaultTime] = value.split("T");
  return (
    <fieldset className="date-time-picker">
      <legend>{label}</legend>
      <DatePicker
        label={t("{0}日期", [label])}
        value={date}
        onChange={(next) => onChange(next ? `${next}T${time}` : "")}
      />
      <Input
        aria-label={t("{0}时间", [label])}
        type="time"
        step="1"
        disabled={!date}
        value={date ? time : ""}
        onInput={(e) =>
          onChange(`${date}T${e.currentTarget.value || defaultTime}`)
        }
      />
    </fieldset>
  );
}
