import { useId, type ComponentProps } from "react";
import { Input } from "../../components/ui/controls";
import { t } from "../../lib/i18n";
import { TemplateFields } from "./TemplateFields";

/** Shared content geometry for the real annotation window and its live preview. */
export function AnnotationForm({ start, end, duration, onTimeChange, disabled, ...fields }: ComponentProps<typeof TemplateFields> & {
  start: number;
  end: number;
  duration: number;
  onTimeChange?: (key: "start" | "end", value: number) => void;
}) {
  const prefix = useId();
  return (
    <div className="annotation-fields">
      <div className="form-grid">
        <label htmlFor={`${prefix}-start`}>
          {t("起点 / s")}
          <Input
            id={`${prefix}-start`}
            type="number"
            step="any"
            min={0}
            max={duration}
            required
            readOnly={!onTimeChange}
            disabled={disabled}
            value={Number.isFinite(start) ? start : ""}
            onChange={(e) =>
              onTimeChange?.("start", e.target.valueAsNumber)
            }
          />
        </label>
        <label htmlFor={`${prefix}-end`}>
          {t("终点 / s")}
          <Input
            id={`${prefix}-end`}
            type="number"
            step="any"
            min={0}
            max={duration}
            required
            readOnly={!onTimeChange}
            disabled={disabled}
            value={Number.isFinite(end) ? end : ""}
            onChange={(e) =>
              onTimeChange?.("end", e.target.valueAsNumber)
            }
          />
        </label>
      </div>
      <TemplateFields {...fields} disabled={disabled} />
    </div>
  );
}
