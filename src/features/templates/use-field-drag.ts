import { useRef, useState, type PointerEvent, type KeyboardEvent } from "react";

type Destination = { group: string; before?: string };
/** Pointer capture avoids the native WebView's file-drop interception of HTML5 DnD. */
export function useFieldDrag(
  move: (field: string, group: string, before?: string) => void,
  disabled: boolean,
) {
  const pending = useRef<{ field: string; x: number; y: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const clear = () => {
    pending.current = null;
    setDragging(null);
    setDestination(null);
  };
  const locate = (event: PointerEvent<HTMLElement>): Destination | null => {
    const list = event.currentTarget.closest(".template-field-list");
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const group = hit?.closest<HTMLElement>("[data-drop-group]");
    if (!list || !group || !list.contains(group)) return null;
    const row = hit?.closest<HTMLElement>("[data-drop-field]");
    if (!row) return { group: group.dataset.dropGroup! };
    const rect = row.getBoundingClientRect();
    const next = row.nextElementSibling as HTMLElement | null;
    return {
      group: group.dataset.dropGroup!,
      before: event.clientY < rect.top + rect.height / 2
        ? row.dataset.dropField : next?.dataset.dropField,
    };
  };
  return {
    dragging,
    destination,
    handlers: (field: string) => ({
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        pending.current = { field, x: event.clientX, y: event.clientY, moved: false };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const drag = pending.current;
        if (!drag || disabled) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
        drag.moved = true;
        setDragging(drag.field);
        const list = event.currentTarget.closest(".template-field-list");
        if (list) {
          const rect = list.getBoundingClientRect();
          if (event.clientY < rect.top + 24) list.scrollTop -= 16;
          else if (event.clientY > rect.bottom - 24) list.scrollTop += 16;
        }
        const next = locate(event);
        setDestination((previous) =>
          previous?.group === next?.group && previous?.before === next?.before
            ? previous : next,
        );
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        const drag = pending.current;
        const target = locate(event);
        clear();
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
        if (!disabled && drag?.moved && target)
          move(drag.field, target.group, target.before);
      },
      onPointerCancel: clear,
      onLostPointerCapture: clear,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === "Escape" && pending.current) {
          event.preventDefault();
          event.stopPropagation();
          clear();
        }
      },
    }),
  };
}
