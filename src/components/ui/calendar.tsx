import { useEffect, useRef, type ComponentProps } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker, type DayButton } from "react-day-picker";
import { zhCN, enUS } from "react-day-picker/locale";
import { Button } from "./button";
import { t, useLocale } from "../../lib/i18n";

/** shadcn Calendar / React DayPicker, adapted to our shared Button and font.css.
 * https://ui.shadcn.com/docs/components/radix/calendar
 * Vendor styles are intentionally not imported: typography has one owner.
 */
export function Calendar({
  className = "",
  components,
  labels,
  ...props
}: ComponentProps<typeof DayPicker>) {
  const locale = useLocale();
  return (
    <DayPicker
      showOutsideDays
      locale={locale === "en" ? enUS : zhCN}
      className={`ui-calendar ${className}`}
      labels={{
        labelPrevious: () => t("上个月"),
        labelNext: () => t("下个月"),
        labelDayButton: (date, modifiers) =>
          `${date.toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric", weekday: "long" })}${modifiers.today ? `，${t("今天")}` : ""}${modifiers.selected ? `，${t("已选择")}` : ""}`,
        ...labels,
      }}
      components={{
        Chevron: ({ orientation, className }) => {
          const Icon =
            orientation === "left"
              ? ChevronLeft
              : orientation === "right"
                ? ChevronRight
                : ChevronDown;
          return <Icon size={16} className={className} aria-hidden="true" />;
        },
        DayButton: CalendarDayButton,
        PreviousMonthButton: ({ className = "", ...buttonProps }) => (
          <Button
            variant="ghost"
            size="icon"
            className={`calendar-nav ${className}`}
            {...buttonProps}
          />
        ),
        NextMonthButton: ({ className = "", ...buttonProps }) => (
          <Button
            variant="ghost"
            size="icon"
            className={`calendar-nav ${className}`}
            {...buttonProps}
          />
        ),
        ...components,
      }}
      {...props}
    />
  );
}
function CalendarDayButton({
  day: _day,
  modifiers,
  className = "",
  ...props
}: ComponentProps<typeof DayButton>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);
  return (
    <Button
      ref={ref}
      variant="ghost"
      className={`calendar-day ${className}`}
      data-selected={modifiers.selected || undefined}
      {...props}
    />
  );
}
