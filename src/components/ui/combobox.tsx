import { useEffect, useId, useRef, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import { Input } from "./controls";
import { Button } from "./button";
/** Editable, bounded suggestion list; text remains valid outside the suggestions. */
export function Combobox({
  id,
  label,
  descriptionId,
  required,
  value,
  onChange,
  suggestions,
  onRequestSuggestions,
  disabled,
  placeholder,
  maxLength,
}: {
  id: string;
  label: string;
  descriptionId?: string;
  required?: boolean;
  value: string;
  onChange: (v: string) => void;
  suggestions: string[];
  onRequestSuggestions?: () => void;
  disabled?: boolean;
  placeholder?: string;
  maxLength?: number;
}) {
  const listId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const dialog = anchor.current?.closest<HTMLElement>('[role="dialog"]');
  const input = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [browsing, setBrowsing] = useState(false);
  const [limit, setLimit] = useState(100);
  const query = browsing ? "" : value.toLocaleLowerCase();
  const matches = suggestions.filter(s => s.toLocaleLowerCase().includes(query));
  const options = matches.slice(0, limit);
  const expanded = open && !disabled && options.length > 0;
  useEffect(() => {
    if (expanded && active >= 0) {
      content.current
        ?.querySelector(`[data-index="${active}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [active, expanded]);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      onRequestSuggestions?.();
      setBrowsing(!!onRequestSuggestions);
    }
    setLimit(100);
    if (!next) setActive(-1);
  };
  const choose = (text: string) => {
    input.current?.focus({ preventScroll: true });
    onChange(text);
    setOpen(false);
    setActive(-1);
  };
  return (
    <PopoverPrimitive.Root open={expanded} onOpenChange={changeOpen}>
      <div className="combobox">
        <PopoverPrimitive.Anchor asChild>
          <div className="combobox-input" ref={anchor}>
            <Input
              ref={input}
              id={id}
              placeholder={placeholder}
              maxLength={maxLength}
              role="combobox"
              aria-label={label}
              aria-describedby={descriptionId}
              aria-required={required}
              aria-expanded={expanded}
              aria-controls={expanded ? listId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                expanded && active >= 0 && active < options.length
                  ? `${listId}-${active}`
                  : undefined
              }
              value={value}
              disabled={disabled}
              onChange={(e) => {
                onChange(e.target.value);
                setBrowsing(false);
                setLimit(100);
                setOpen(true);
                setActive(-1);
              }}
              onFocus={() => changeOpen(true)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape" && open) {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (!open) changeOpen(true);
                  if (onRequestSuggestions && e.key === "ArrowDown" && active === options.length - 1 && options.length < matches.length) {
                    setLimit(limit + 100);
                    setActive(active + 1);
                    return;
                  }
                  setOpen(true);
                  setActive((i) =>
                    options.length
                      ? i < 0
                        ? e.key === "ArrowDown"
                          ? 0
                          : options.length - 1
                        : (i +
                            (e.key === "ArrowDown" ? 1 : -1) +
                            options.length) %
                          options.length
                      : -1,
                  );
                } else if (
                  e.key === "Enter" &&
                  open &&
                  active >= 0 &&
                  options[active] !== undefined
                ) {
                  e.preventDefault();
                  choose(options[active]);
                }
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label={label}
              aria-expanded={expanded}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                input.current?.focus({ preventScroll: true });
                changeOpen(!expanded);
              }}
            >
              <ChevronDown size={14} />
            </Button>
          </div>
        </PopoverPrimitive.Anchor>
      </div>
      {/* Keep the list inside its modal so the dialog permits wheel and touch scrolling. */}
      <PopoverPrimitive.Portal container={dialog}>
        <PopoverPrimitive.Content
          ref={content}
          sideOffset={4}
          align="start"
          collisionBoundary={dialog ?? undefined}
          collisionPadding={8}
          hideWhenDetached
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (anchor.current?.contains(e.target as Node)) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (e.isComposing) e.preventDefault();
          }}
          id={listId}
          role="listbox"
          aria-label={label}
          onScroll={onRequestSuggestions && (e => {
            const el = e.currentTarget;
            if (limit < matches.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 32) setLimit(limit + 100);
          })}
          className="combobox-options"
        >
          {options.map((s, i) => (
            <div
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === active}
              key={s}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
            >
              {s}
            </div>
          ))}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
