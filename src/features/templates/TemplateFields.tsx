import { CircleHelp } from "lucide-react";
import { type CSSProperties, useId, useLayoutEffect, useRef } from "react";
import {
  Checkbox,
  Input,
  RadioGroup,
  Select,
  Textarea,
  Tooltip,
} from "../../components/ui/controls";
import { Combobox } from "../../components/ui/combobox";
import { ChoicePicker } from "../../components/ui/choice-picker";
import { Button } from "../../components/ui/button";
import type { Field, Row, Template, Widget } from "../../lib/contracts";
import { annotationOptions, fieldSuggestions, groups, multiValues } from "./template-model";
import { t } from "../../lib/i18n";
import "./templates.css";
/** Remove only the unused end of a wrapped default toggle label. Layout stays
 * unchanged, so measuring cannot cause a resize loop or move a later text line. */
function useToggleLabelGap(enabled: boolean, text: string, required: boolean) {
  const ref = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => {
    const label = ref.current;
    const value = label?.nextElementSibling;
    if (!enabled || !label || !(value instanceof HTMLElement) ||
      typeof ResizeObserver === "undefined" || !Range.prototype.getClientRects) return;
    const measure = () => {
      const range = document.createRange();
      const right = [...label.children].flatMap(child => {
        range.selectNodeContents(child);
        return [...range.getClientRects()].map(rect => rect.right);
      });
      if (!right.length) return;
      const slack = Math.max(0, label.getBoundingClientRect().right - Math.max(...right));
      value.style.setProperty("--template-label-slack", `${slack}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(label);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
      value.style.removeProperty("--template-label-slack");
    };
  }, [enabled, text, required]);
  return ref;
}
export function FieldControl({
  field: f,
  widget,
  labelPlacement = "left",
  labelWidth,
  contentAlign = "left",
  value,
  disabled,
  onChange,
}: {
  field: Field;
  widget: Widget;
  labelPlacement?: "left" | "top" | "hidden";
  labelWidth?: "auto" | number;
  contentAlign?: "left" | "center" | "right";
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const labelRef = useToggleLabelGap(labelWidth === undefined && labelPlacement === "left" &&
    ["checkbox", "tristate", "switch"].includes(widget), t(f.label), f.required);
  const helpId = f.description ? `${id}-help` : undefined;
  // Also handles templates already loaded by a running desktop backend before this update.
  const options = annotationOptions(f).map((o) => ({
    ...o,
    label: t(o.label),
  }));
  const historical =
    f.kind === "select" &&
    value !== "" &&
    !options.some((o) => o.value === value);
  const choices = [
    ...options,
    ...(historical ? [{ value, label: `${value}（历史值）` }] : []),
  ];
  const tri = [
    { value: "yes", label: t("是") },
    { value: "no", label: t("否") },
  ];
  const values = multiValues(value);
  const unknown =
    f.kind === "multiselect"
      ? values.filter((v) => !options.some((o) => o.value === v))
      : [];
  const hasWarning =
    historical ||
    (f.kind === "multiselect" && !!value && !value.startsWith("["));
  const descriptionId =
    [helpId, hasWarning ? `${id}-warning` : ""].filter(Boolean).join(" ") ||
    undefined;
  const accessibility = { descriptionId, required: f.required };
  let control;
  if (widget === "checkbox")
    control = (
      <Checkbox
        id={id}
        hideLabel
        label={t(f.label)}
        {...accessibility}
        checked={value === "yes"}
        disabled={disabled}
        onChange={(v) => onChange(v ? "yes" : "no")}
      />
    );
  else if (widget === "switch")
    control = (
      <Button
        id={id}
        className="template-switch"
        variant="ghost"
        role="switch"
        aria-checked={value === "yes"}
        aria-label={t(f.label)}
        aria-describedby={descriptionId}
        aria-required={f.required}
        disabled={disabled}
        onClick={() => onChange(value === "yes" ? "no" : "yes")}
      >
        <span />
        <span className="sr-only">{t(f.label)}</span>
      </Button>
    );
  else if (widget === "tristate")
    control = (
      <Checkbox
        id={id}
        hideLabel
        label={t(f.label)}
        {...accessibility}
        checked={value === "" ? "indeterminate" : value === "yes"}
        disabled={disabled}
        onChange={(checked) => onChange(checked ? "yes" : "no")}
      />
    );
  else if (widget === "radio")
    control = (
      <RadioGroup
        id={id}
        label={t(f.label)}
        {...accessibility}
        value={value}
        options={f.kind === "tristate" ? tri : choices}
        onChange={onChange}
        disabled={disabled}
      />
    );
  else if (widget === "select")
    control = (
      <Select
        id={id}
        label={t(f.label)}
        {...accessibility}
        value={value}
        options={choices}
        onChange={onChange}
        disabled={disabled}
      />
    );
  else if (widget === "combobox" && f.kind === "select")
    control = (
      <ChoicePicker
        id={id}
        label={t(f.label)}
        {...accessibility}
        values={value ? [value] : []}
        options={choices}
        onChange={(v) => onChange(v[0] ?? "")}
        disabled={disabled}
      />
    );
  else if (widget === "combobox")
    control = (
      <Combobox
        id={id}
        label={t(f.label)}
        {...accessibility}
        value={value}
        suggestions={fieldSuggestions(f)}
        onChange={onChange}
        disabled={disabled}
      />
    );
  else if (widget === "multiSelect")
    control = (
      <ChoicePicker
        id={id}
        label={t(f.label)}
        {...accessibility}
        values={values}
        options={[
          ...options,
          ...unknown.map((v) => ({ value: v, label: `${v}（历史值）` })),
        ]}
        multiple
        onChange={(v) => onChange(JSON.stringify(v))}
        disabled={disabled}
      />
    );
  else if (widget === "checkboxGroup")
    control = (
      <div
        id={id}
        role="group"
        aria-label={t(f.label)}
        aria-describedby={descriptionId}
        aria-required={f.required}
        className="template-checkboxes"
      >
        {[
          ...options,
          ...unknown.map((v) => ({ value: v, label: `${v}（历史值）` })),
        ].map((o) => (
          <Checkbox
            key={o.value}
            label={o.label}
            checked={values.includes(o.value)}
            onChange={(v) =>
              onChange(
                JSON.stringify(
                  v
                    ? [...values, o.value]
                    : values.filter((x) => x !== o.value),
                ),
              )
            }
            disabled={disabled}
          />
        ))}
      </div>
    );
  else if (widget === "textarea")
    control = (
      <Textarea
        id={id}
        aria-label={t(f.label)}
        aria-describedby={descriptionId}
        aria-required={f.required}
        value={value}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
    );
  else
    control = (
      <Input
        id={id}
        aria-label={t(f.label)}
        aria-describedby={descriptionId}
        aria-required={f.required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
    );
  const toggle = widget === "checkbox" || widget === "tristate";
  const compact = [
    "checkbox",
    "tristate",
    "switch",
    "radio",
    "checkboxGroup",
  ].includes(widget);
  const labelTooltip = f.description ? (
    <div className="template-label-tooltip" onClick={event => event.stopPropagation()}>
      <div>{t(f.label)}</div>
      <div className="template-label-description">
        <CircleHelp size={14} aria-hidden="true" />
        <span>{f.description}</span>
      </div>
    </div>
  ) : t(f.label);
  return (
    <div
      className="template-field"
      data-placement={labelPlacement}
      data-label-width={labelWidth === undefined ? "default" : labelWidth === "auto" ? "auto" : "fixed"}
      data-widget={widget}
      style={typeof labelWidth === "number" ? { "--template-label-width": `${labelWidth}px` } as CSSProperties : undefined}
      data-align={compact ? contentAlign : "left"}
      data-compact={compact}
      data-multiline={widget === "textarea"}
      data-choice={toggle ? "toggle" : undefined}
      data-inactive={disabled || undefined}
    >
      {f.description && <span id={helpId} className="sr-only">{f.description}</span>}
      <div className="template-field-body" onClick={toggle ? event => {
        // Native labels/buttons handle their own click. Include only the remaining row gaps.
        if (!disabled && event.target instanceof Element && !event.target.closest("label,button,input")) {
          onChange(value === "yes" ? "no" : "yes");
        }
      } : undefined}>
        {labelPlacement !== "hidden" && (
          <Tooltip content={labelTooltip}>
            <label ref={labelRef} className="template-field-label" htmlFor={id} tabIndex={0}>
              <span className="template-label-text">{t(f.label)}</span>
              {f.required && (
                <span className="required template-required-marker">*</span>
              )}
            </label>
          </Tooltip>
        )}
        <div className="template-field-value">
          {labelPlacement === "hidden" && f.required && (
            <small className="required">{t("必填")}</small>
          )}
          {labelPlacement === "hidden" && f.description ? (
            <Tooltip content={labelTooltip}>
              <div className="template-field-control" tabIndex={0} aria-label={t(f.label)}>{control}</div>
            </Tooltip>
          ) : <div className="template-field-control">{control}</div>}
          {hasWarning && (
            <div id={`${id}-warning`}>
              {historical && (
                <small className="template-warning">
                  {t("历史值已保留，请选择有效选项后保存。")}
                </small>
              )}
              {f.kind === "multiselect" && value && !value.startsWith("[") && (
                <small className="template-warning">
                  {t("历史值：")}
                  {value}
                  {t("。请选择有效选项后保存。")}
                </small>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export function TemplateFields({
  template,
  row,
  disabled,
  onChange,
  selectedField,
  selectedGroup,
}: {
  template: Template;
  selectedField?: string;
  selectedGroup?: string;
  row: Row;
  disabled?: boolean;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <div className="template-groups">
      {groups(template).map((g) => {
        const layout = g.layout!;
        const normal = g.items.filter((i) => i.span !== "full");
        const compact = normal.every((i) =>
          ["checkbox", "tristate", "switch"].includes(i.widget),
        );
        // Match the compact label column so three choices fit the annotation dialog.
        // Smaller previews still wrap; text inputs retain their larger minimum.
        const minimum = compact ? "9.5rem" : "20rem";
        return (
          <section
            className="template-group"
            key={g.id}
            aria-label={g.label}
            data-selected={selectedGroup === g.id}
            data-layout={layout.mode}
            style={
              {
                "--template-columns":
                  layout.mode === "grid" ? layout.maxColumns : 1,
                "--template-cell-min": minimum,
                "--template-flow-align":
                  layout.align === "right"
                    ? "flex-end"
                    : layout.align === "center"
                      ? "center"
                      : "flex-start",
              } as CSSProperties
            }
          >
            {g.showHeading && g.label && <h3>{t(g.label)}</h3>}
            <div className="template-group-fields">
              {g.items.map((item) => {
                const f = template.fields.find((f) => f.key === item.field);
                return f ? (
                  <div
                    key={f.key}
                    className={`template-cell ${item.span === "full" ? "template-full" : ""}`}
                    data-selected={selectedField === f.key}
                    data-sized={
                      !["checkbox", "tristate", "switch"].includes(item.widget)
                    }
                  >
                    <FieldControl
                      field={f}
                      widget={item.widget}
                      contentAlign={item.contentAlign}
                      labelWidth={item.labelWidth}
                      labelPlacement={
                        item.showLabel === false
                          ? "hidden"
                          : (item.labelPlacement ?? (item.widget === "textarea" ? "top" : "left"))
                      }
                      value={row[f.key] ?? ""}
                      disabled={disabled}
                      onChange={(value) => onChange(f.key, value)}
                    />
                  </div>
                ) : null;
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
