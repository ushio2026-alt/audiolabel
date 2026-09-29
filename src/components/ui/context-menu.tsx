import * as Primitive from "@radix-ui/react-context-menu";
import type { ComponentProps } from "react";

export const ContextMenu = Primitive.Root;
export function ContextMenuTrigger(
  props: ComponentProps<typeof Primitive.Trigger>,
) {
  return (
    <Primitive.Trigger
      {...props}
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (
          event.key === "ContextMenu" ||
          (event.shiftKey && event.key === "F10")
        ) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: rect.left + 8,
              clientY: rect.bottom,
            }),
          );
        }
      }}
    />
  );
}
export const ContextMenuPortal = Primitive.Portal;
export const ContextMenuContent = Primitive.Content;
export const ContextMenuItem = Primitive.Item;
export const ContextMenuSeparator = Primitive.Separator;
