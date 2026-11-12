import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { observeSettledSize } from "../../components/ui/panel-motion";
import type { Range } from "./model";

/** Keep actions close to the visible selection, including very narrow/offscreen ranges. */
export function SelectionActions({ range, view, children }: { range: Range; view: Range; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = panel.current!;
    return observeSettledSize([element], () => setWidth(element.getBoundingClientRect().width));
  }, []);
  const visible = range.map(time => Math.max(view[0], Math.min(view[1], time)));
  const center = ((visible[0] + visible[1]) / 2 - view[0]) / (view[1] - view[0]) * 100;
  return <div ref={panel} className="selection-actions"
    style={{ left: `clamp(8px, calc(${center}% - ${width / 2}px), max(8px, calc(100% - ${width + 8}px)))` }}
    onPointerDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()}>
    {children}
  </div>;
}
