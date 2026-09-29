import { Group, Panel, Separator, usePanelRef } from "react-resizable-panels";
import { useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { beginPanelMotion, finishPanelMotion, prefersReducedMotion } from "./panel-motion";
export const ResizablePanel = Panel;
export function ResizablePanelGroup({
  className = "",
  onPointerDownCapture,
  onKeyDownCapture,
  ...props
}: ComponentProps<typeof Group>) {
  return <Group tabIndex={-1} className={`resizable-group ${className}`} {...props}
    onPointerDownCapture={event => {
      if ((event.target as HTMLElement).closest('[data-separator]')) finishPanelMotion(event.currentTarget);
      onPointerDownCapture?.(event);
    }}
    onKeyDownCapture={event => {
      if ((event.target as HTMLElement).closest('[data-separator]')) finishPanelMotion(event.currentTarget);
      onKeyDownCapture?.(event);
    }} />;
}

export function CollapsiblePanel({ open, keepMounted = false, panelRef: suppliedRef, children, ...props }:
  Omit<ComponentProps<typeof Panel>, "panelRef" | "collapsible" | "collapsedSize" | "elementRef"> & {
    open: boolean; keepMounted?: boolean; panelRef?: RefObject<ReturnType<typeof usePanelRef>["current"]>;
  }) {
  const ownRef = usePanelRef();
  const panelRef = suppliedRef ?? ownRef;
  const element = useRef<HTMLDivElement>(null);
  // defaultSize participates in the library's registration effect. Updating it
  // after a drag discards expandToSize; keep initialization separate from resize.
  const initialSize = useRef(open ? props.defaultSize : 0);
  const expandedOnce = useRef(open);
  const previousOpen = useRef(open);
  const [present, setPresent] = useState(open);
  useLayoutEffect(() => {
    // The parent Group registers after children; initial sizing belongs to defaultSize.
    // This also avoids replaying a mount animation under React StrictMode.
    if (previousOpen.current === open) return;
    previousOpen.current = open;
    const group = element.current?.parentElement;
    if (!group) return;
    if (!open && element.current?.contains(document.activeElement)) group.focus({ preventScroll: true });
    const animate = !prefersReducedMotion();
    let finish: (() => void) | undefined;
    if (animate) {
      finish = beginPanelMotion(group, () => setPresent(open));
      // Establish transition styles before the library publishes its new flex sizes.
      void group.offsetWidth;
    } else setPresent(open);
    if (open) {
      setPresent(true);
      if (!expandedOnce.current && props.defaultSize !== undefined) panelRef.current?.resize(props.defaultSize);
      else panelRef.current?.expand();
      expandedOnce.current = true;
    } else panelRef.current?.collapse();
    return finish;
  }, [open, panelRef]);
  return <Panel {...props} defaultSize={initialSize.current} elementRef={element} panelRef={panelRef} collapsible collapsedSize={0}>
    <div className="panel-motion-content" data-open={open} inert={!open} aria-hidden={!open}>
      {(open || present || keepMounted) && children}
    </div>
  </Panel>;
}
export function ResizableHandle({
  className = "",
  ...props
}: ComponentProps<typeof Separator>) {
  return <Separator className={`resizable-handle ${className}`} {...props} />;
}

export { usePanelRef } from "react-resizable-panels";
