import { t, useLocale } from "../../lib/i18n";
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "./button";
import { Checkbox, Input } from "./controls";
import type { Choice } from "../../lib/contracts";
/** Searchable constrained choice list. Free text never becomes a field value. */
export function ChoicePicker({
  id,
  label,
  descriptionId,
  required,
  options,
  values,
  multiple,
  disabled,
  onChange,
}: {
  id?: string;
  label: string;
  descriptionId?: string;
  required?: boolean;
  options: Choice[];
  values: string[];
  multiple?: boolean;
  disabled?: boolean;
  onChange: (values: string[]) => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const filtered = options.filter((o) =>
    o.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <Popover.Root
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        setQuery("");
      }}
    >
      <Popover.Trigger asChild>
        <Button
          id={id}
          variant="outline"
          disabled={disabled}
          className="choice-picker-trigger"
          aria-label={label}
          aria-describedby={descriptionId}
          aria-required={required}
        >
          <span>
            {values
              .map(
                (v) =>
                  options.find((o) => o.value === v)?.label ?? `${v}（历史值）`,
              )
              .join("、") || "请选择"}
          </span>
          <ChevronDown size={14} />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="popover-content choice-picker-content"
          sideOffset={4}
          aria-label={label}
        >
          <Input
            aria-label={`搜索${label}`}
            placeholder={t("搜索选项…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="choice-picker-list">
            {filtered.map((o) =>
              multiple ? (
                <Checkbox
                  key={o.value}
                  label={o.label}
                  checked={values.includes(o.value)}
                  onChange={(v) =>
                    onChange(
                      v
                        ? [...values, o.value]
                        : values.filter((x) => x !== o.value),
                    )
                  }
                />
              ) : (
                <Button
                  key={o.value}
                  variant="ghost"
                  onClick={() => {
                    onChange([o.value]);
                    setOpen(false);
                  }}
                >
                  {values.includes(o.value) && <Check size={14} />}{" "}
                  {o.label || "未标注"}
                </Button>
              ),
            )}
            {!filtered.length && <p className="muted">{t("没有匹配选项")}</p>}
          </div>
          <Button variant="ghost" onClick={() => onChange([])}>
            {t("清空选择")}
          </Button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
