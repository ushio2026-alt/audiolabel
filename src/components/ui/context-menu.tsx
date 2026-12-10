import { ChevronRight } from "lucide-react";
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

export const ContextMenuCheckboxItem = Primitive.CheckboxItem;
export const ContextMenuItemIndicator = Primitive.ItemIndicator;
export function ContextSubmenu({ label, icon, children, disabled, onOpenChange }: {
  label: string; icon: React.ReactNode; children: React.ReactNode; disabled?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  return <Primitive.Sub onOpenChange={onOpenChange}>
    <Primitive.SubTrigger className="menu-item" disabled={disabled}>{icon}<span>{label}</span><ChevronRight size={14} className="menu-sub-arrow" /></Primitive.SubTrigger>
    <Primitive.Portal><Primitive.SubContent className="menu-content menu-sub-content" sideOffset={4} collisionPadding={8}>{children}</Primitive.SubContent></Primitive.Portal>
  </Primitive.Sub>;
}
