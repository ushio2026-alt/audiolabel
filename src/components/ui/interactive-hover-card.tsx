import { useEffect, useRef, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/** Hover opens without taking focus; activating the trigger enters the actions. */
export function InteractiveHoverCard({ children, content, open, onOpenChange }: {
  children: ReactNode; content: ReactNode; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const activated = useRef(false);
  const cancel = () => { clearTimeout(timer.current); timer.current = undefined; };
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (next: boolean) => { cancel(); onOpenChange(next); };
  const enter = () => {
    cancel();
    if (!open) timer.current = setTimeout(() => { activated.current = false; onOpenChange(true); }, 350);
  };
  const leave = () => {
    cancel();
    timer.current = setTimeout(() => {
      if (!activated.current && !panel.current?.contains(document.activeElement)) onOpenChange(false);
    }, 200);
  };
  return <Popover open={open} onOpenChange={change}>
    <PopoverTrigger asChild onPointerEnter={enter} onPointerLeave={leave} onClick={event => {
      event.preventDefault();
      activated.current = true;
      change(true);
      if (open) panel.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    }}>{children}</PopoverTrigger>
    <PopoverContent ref={panel} className="hover-card" onPointerEnter={cancel} onPointerLeave={leave}
      onOpenAutoFocus={event => { if (!activated.current) event.preventDefault(); }}
      onCloseAutoFocus={event => { if (!activated.current) event.preventDefault(); activated.current = false; }}
      onEscapeKeyDown={cancel}>
      {content}
    </PopoverContent>
  </Popover>;
}
