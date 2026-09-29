import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "./controls";
import { Button } from "./button";
/** Editable, bounded suggestion list; text remains valid outside the suggestions. */
export function Combobox({
  id,
  label,
  value,
  onChange,
  suggestions,
  disabled,
  placeholder,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  suggestions: string[];
  disabled?: boolean;
  placeholder?: string;
  maxLength?: number;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = suggestions
    .filter((s) => s.toLocaleLowerCase().includes(value.toLocaleLowerCase()))
    .slice(0, 100);
  const choose = (text: string) => {
    onChange(text);
    setOpen(false);
    setActive(-1);
  };
  return (
    <div
      className="combobox"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
          setActive(-1);
        }
      }}
    >
      <div className="combobox-input">
        <Input
          id={id}
          placeholder={placeholder}
          maxLength={maxLength}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && active >= 0 ? `${listId}-${active}` : undefined
          }
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              setActive((i) =>
                options.length
                  ? i < 0
                    ? e.key === "ArrowDown"
                      ? 0
                      : options.length - 1
                    : (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) %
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
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronDown size={14} />
        </Button>
      </div>
      {open && options.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="combobox-options"
        >
          {options.map((s, i) => (
            <div
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              key={s}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
            >
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
