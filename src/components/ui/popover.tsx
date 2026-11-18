import * as Primitive from "@radix-ui/react-popover";
import type { ComponentProps } from "react";
export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverAnchor = Primitive.Anchor;
export function PopoverContent({
  className = "",
  align = "start",
  sideOffset = 6,
  ...props
}: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        data-slot="popover-content"
        className={`popover-content ${className}`}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        {...props}
      />
    </Primitive.Portal>
  );
}
