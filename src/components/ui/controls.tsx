import { useShortcut } from "../../features/shortcuts/ShortcutContext";
import type { ActionId } from "../../features/shortcuts/actions";
import { ShortcutKeys } from "./kbd";
import { t } from "../../lib/i18n";
import * as CollapsiblePrimitive from "@radix-ui/react-collapsible";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as RadioPrimitive from "@radix-ui/react-radio-group";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { Check, ChevronDown, X } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useTextScroll } from "./use-text-scroll";
import { Button } from "./button";
export function Input({ className = "", ref, ...props }: ComponentProps<"input">) {
  const input = useTextScroll(ref);
  return <input ref={input} className={`input ${className}`} {...props} />;
}
export function Textarea({
  className = "", ref,
  ...props
}: ComponentProps<"textarea">) {
  const input = useTextScroll(ref);
  return <textarea ref={input} className={`input textarea ${className}`} {...props} />;
}
function ActionKeys({ id }: { id: ActionId }) {
  return <ShortcutKeys binding={useShortcut(id)} />;
}
export function Select({
  shortcutId,
  label,
  descriptionId,
  required,
  id,
  value,
  onChange,
  options,
  disabled,
  trigger,
}: {
  shortcutId?: ActionId;
  trigger?: ReactNode;
  label: string;
  descriptionId?: string;
  required?: boolean;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: {
    value: string;
    label: string;
    icon?: ReactNode;
    shortcutId?: ActionId;
  }[];
  disabled?: boolean;
}) {
  return (
    <SelectPrimitive.Root
      value={`value:${value}`}
      onValueChange={(v) => onChange(v.slice(6))}
      disabled={disabled}
    >
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          <SelectPrimitive.Trigger
            id={id}
            className={
              trigger ? "button button-ghost icon-select" : "select-trigger"
            }
            aria-label={label}
            aria-describedby={descriptionId}
            aria-required={required}
          >
            {trigger ?? (
              <>
                {options.find((option) => option.value === value)?.icon}
                <SelectPrimitive.Value />
                <SelectPrimitive.Icon>
                  <ChevronDown size={14} />
                </SelectPrimitive.Icon>
              </>
            )}
          </SelectPrimitive.Trigger>
        </TooltipPrimitive.Trigger>
        {trigger && (
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Content className="tooltip" sideOffset={6}>
              {label}{shortcutId && <ActionKeys id={shortcutId} />}
            </TooltipPrimitive.Content>
          </TooltipPrimitive.Portal>
        )}
      </TooltipPrimitive.Root>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="select-content"
          position="popper"
          sideOffset={4}
        >
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                className="select-item"
                key={option.value}
                value={`value:${option.value}`}
              >
                {option.icon}
                <SelectPrimitive.ItemText>
                  {option.label}
                </SelectPrimitive.ItemText>
                {option.shortcutId && <ActionKeys id={option.shortcutId} />}
                <SelectPrimitive.ItemIndicator className="menu-check">
                  <Check size={14} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
export function Checkbox({
  label,
  descriptionId,
  required,
  checked,
  onChange,
  disabled,
  id: providedId,
  hideLabel = false,
}: {
  label: string;
  descriptionId?: string;
  required?: boolean;
  checked: boolean | "indeterminate";
  onChange: (value: boolean) => void;
  disabled?: boolean;
  id?: string;
  hideLabel?: boolean;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  return (
    <label className="checkbox-field" htmlFor={id}>
      <CheckboxPrimitive.Root
        id={id}
        aria-label={hideLabel ? label : undefined}
        aria-describedby={descriptionId}
        aria-required={required}
        className="checkbox"
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        disabled={disabled}
      >
        <CheckboxPrimitive.Indicator className="checkbox-indicator">
          {checked === "indeterminate" ? (
            <span aria-hidden="true">−</span>
          ) : (
            <Check size={13} />
          )}
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      {!hideLabel && <span>{label}</span>}
    </label>
  );
}
export function IconButton({
  shortcutId,
  label,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  label: string;
  shortcutId?: ActionId;
}) {
  const binding = useShortcut(shortcutId, label);
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content className="tooltip" sideOffset={6}>
          {label}
          <ShortcutKeys binding={binding} />
          <TooltipPrimitive.Arrow />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
export const TooltipProvider = TooltipPrimitive.Provider;
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  wide = false,
  fullscreen = false,
  busy = false,
  className = "",
  frosted = false,
  onAfterClose,
  inlinePreview = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  fullscreen?: boolean;
  busy?: boolean;
  className?: string;
  frosted?: boolean;
  onAfterClose?: () => void;
  inlinePreview?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const contents = (
    <>
      {!inlinePreview && <div className="dialog-heading">
        <div>
          <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description>{description}</DialogPrimitive.Description>
        </div>
        <IconButton label={t("关闭弹窗")} onClick={onClose} disabled={busy || inlinePreview}>
          <X size={16} />
        </IconButton>
      </div>}
      <div className="dialog-body">{children}</div>
      {footer && <div className="dialog-footer">{footer}</div>}
    </>
  );
  if (inlinePreview) return open ? (
    <div className={`dialog dialog-inline ${className}`} role="group" aria-label={title}>
      {contents}
    </div>
  ) : null;
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={`dialog-overlay ${frosted ? "dialog-overlay-frosted" : ""}`}
        />
        <DialogPrimitive.Content
          ref={content}
          className={`dialog ${className} ${wide ? "dialog-wide" : ""} ${fullscreen ? "dialog-fullscreen" : ""}`}
          onOpenAutoFocus={(e) => {
            returnFocus.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            const input = content.current?.querySelector<HTMLElement>(
              ".dialog-body input,.dialog-body textarea,.dialog-body [data-dialog-autofocus]",
            );
            // Radix otherwise focuses the header close button and opens its tooltip.
            // Keep automatic focus on a meaningful field, or the dialog itself.
            e.preventDefault();
            (input ?? content.current)?.focus();
          }}
          onCloseAutoFocus={(e) => {
            if (returnFocus.current?.isConnected) {
              e.preventDefault();
              returnFocus.current.focus();
            }
            onAfterClose?.();
          }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            // A nested keyboard interaction may own Escape before the dialog.
            if (
              busy ||
              (e.target instanceof Element &&
                e.target.closest('[data-escape-local="true"]'))
            )
              e.preventDefault();
          }}
        >
          {contents}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
export function Tabs({
  label,
  value,
  onChange,
  items,
  vertical = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  vertical?: boolean;
  items: {
    value: string;
    label: ReactNode;
    content: ReactNode;
  }[];
}) {
  return (
    <TabsPrimitive.Root
      className={`tabs ${vertical ? "tabs-vertical" : ""}`}
      orientation={vertical ? "vertical" : "horizontal"}
      value={value}
      onValueChange={onChange}
    >
      <TabsPrimitive.List className="tab-list" aria-label={label}>
        {items.map((item) => (
          <TabsPrimitive.Trigger
            className="tab-trigger"
            value={item.value}
            key={item.value}
          >
            {item.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {items.map((item) => (
        <TabsPrimitive.Content
          className="tab-content"
          value={item.value}
          key={item.value}
        >
          {item.content}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}
export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  onCommit,
  disabled,
}: {
  label: string;
  value: number[];
  min: number;
  max: number;
  step: number;
  onChange: (v: number[]) => void;
  onCommit?: (v: number[]) => void;
  disabled?: boolean;
}) {
  return (
    <SliderPrimitive.Root
      className="slider"
      value={value}
      min={min}
      max={max}
      step={step}
      onValueChange={onChange}
      onValueCommit={onCommit}
      disabled={disabled}
    >
      <SliderPrimitive.Track className="slider-track">
        <SliderPrimitive.Range className="slider-range" />
      </SliderPrimitive.Track>
      {value.map((_, i) => (
        <SliderPrimitive.Thumb
          className="slider-thumb"
          key={i}
          aria-label={
            value.length > 1
              ? `${label} ${i === 0 ? t("起点") : t("终点")}`
              : label
          }
        />
      ))}
    </SliderPrimitive.Root>
  );
}
export function Panel({
  title,
  actions,
  children,
  className = "",
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`} aria-label={title}>
      <header className="panel-heading">
        <h2>{title}</h2>
        <div className="panel-actions">{actions}</div>
      </header>
      {children}
    </section>
  );
}
export function Table({ children }: { children: ReactNode }) {
  return <table className="data-table">{children}</table>;
}
export const TableHeader = (props: ComponentProps<"thead">) => (
  <thead {...props} />
);
export const TableBody = (props: ComponentProps<"tbody">) => (
  <tbody {...props} />
);
export const TableRow = (props: ComponentProps<"tr">) => <tr {...props} />;
export const TableHead = (props: ComponentProps<"th">) => <th {...props} />;
export const TableCell = (props: ComponentProps<"td">) => <td {...props} />;
export function RadioGroup({
  id: providedId,
  label,
  descriptionId,
  required,
  value,
  options,
  onChange,
  disabled,
}: {
  id?: string;
  label: string;
  descriptionId?: string;
  required?: boolean;
  value: string;
  options: {
    value: string;
    label: string;
  }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  return (
    <RadioPrimitive.Root
      id={id}
      className="radio-group"
      aria-label={label}
      aria-describedby={descriptionId}
      aria-required={required}
      value={`value:${value}`}
      onValueChange={(v) => onChange(v.slice(6))}
      disabled={disabled}
    >
      {options.map((option, index) => (
        <label className="radio-option" htmlFor={`${id}-${index}`} key={option.value}>
          <RadioPrimitive.Item
            className="radio"
            id={`${id}-${index}`}
            value={`value:${option.value}`}
          >
            <RadioPrimitive.Indicator className="radio-indicator" />
          </RadioPrimitive.Item>
          <span>{option.label}</span>
        </label>
      ))}
    </RadioPrimitive.Root>
  );
}
/** Keeps drafts mounted when collapsed; Radix owns disclosure keyboard semantics. */
export function PropertyGroup({
  title,
  children,
  className = "",
  disabled = false,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <CollapsiblePrimitive.Root
      defaultOpen
      className={`property-group ${className}`}
      disabled={disabled}
    >
      <CollapsiblePrimitive.Trigger className="property-heading">
        <ChevronDown size={12} />
        {title}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePrimitive.Content forceMount className="property-content">
        <fieldset disabled={disabled} className="property-body">
          {children}
        </fieldset>
      </CollapsiblePrimitive.Content>
    </CollapsiblePrimitive.Root>
  );
}
export function Popover({
  shortcutId,
  label,
  trigger,
  children,
  className = "",
  open,
  onOpenChange,
}: {
  label: string;
  shortcutId?: ActionId;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
}) {
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <IconButton size="small" shortcutId={shortcutId} label={label}>
          {trigger}
        </IconButton>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className={`popover-content ${className}`}
          sideOffset={5}
          aria-label={label}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
/** Suggestions never normalize historical multiline notes or change them on focus. */
export function SuggestedText({
  id,
  label,
  value,
  onChange,
  suggestions,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  suggestions: string[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="suggested-text">
      <Textarea
        id={id}
        aria-label={label}
        value={value}
        disabled={disabled}
        rows={1}
        onChange={(e) => onChange(e.target.value)}
      />
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Trigger asChild>
          <IconButton disabled={disabled} label={t("备注建议")}>
            <ChevronDown size={14} />
          </IconButton>
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            className="popover-content note-suggestions"
            sideOffset={4}
            aria-label={t("备注建议")}
          >
            {suggestions.map((text) => (
              <Button
                key={text}
                variant="ghost"
                onClick={() => {
                  onChange(text);
                  setOpen(false);
                }}
              >
                {text}
              </Button>
            ))}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  );
}
export function TabStrip({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: {
    value: string;
    label: string;
  }[];
}) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onChange}>
      <TabsPrimitive.List aria-label={label} className="file-tabs">
        {items.map((item) => (
          <TabsPrimitive.Trigger
            key={item.value}
            value={item.value}
            className="tab-trigger"
          >
            {item.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}

/** Short, intentional help; never fall back to the browser's native title bubble. */
export function Tooltip({
  content,
  children,
  side,
  open,
  onOpenChange,
}: {
  content: ReactNode;
  children: ReactNode;
  side?: ComponentProps<typeof TooltipPrimitive.Content>["side"];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <TooltipPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content className="tooltip" side={side} sideOffset={6}>
          {content}
          <TooltipPrimitive.Arrow />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
