import * as Primitive from "@radix-ui/react-scroll-area";
import type { ComponentProps, Ref, ReactNode } from "react";
export function ScrollArea({
  children,
  className = "",
  viewportRef,
  onScroll,
  overlay,
  ...props
}: ComponentProps<typeof Primitive.Viewport> & {
  viewportRef?: Ref<HTMLDivElement>;
  overlay?: ReactNode;
}) {
  return (
    <Primitive.Root className={`scroll-area ${className}`} type="auto">
      <Primitive.Viewport
        ref={viewportRef}
        className="scroll-viewport"
        onScroll={onScroll}
        {...props}
      >
        {children}
      </Primitive.Viewport>
      <ScrollBar />
      <ScrollBar orientation="horizontal" />
      <Primitive.Corner />
      {overlay}
    </Primitive.Root>
  );
}
export function ScrollBar({
  orientation = "vertical",
}: {
  orientation?: "vertical" | "horizontal";
}) {
  return (
    <Primitive.Scrollbar orientation={orientation} className="scroll-bar">
      <Primitive.Thumb className="scroll-thumb" />
    </Primitive.Scrollbar>
  );
}
