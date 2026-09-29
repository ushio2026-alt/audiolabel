import { Group, Panel, Separator } from "react-resizable-panels";
import type { ComponentProps } from "react";
export const ResizablePanel = Panel;
export function ResizablePanelGroup({
  className = "",
  ...props
}: ComponentProps<typeof Group>) {
  return <Group className={`resizable-group ${className}`} {...props} />;
}
export function ResizableHandle({
  className = "",
  ...props
}: ComponentProps<typeof Separator>) {
  return <Separator className={`resizable-handle ${className}`} {...props} />;
}

export { usePanelRef } from "react-resizable-panels";
