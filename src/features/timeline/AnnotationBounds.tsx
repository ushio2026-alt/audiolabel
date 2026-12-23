import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Tooltip } from "../../components/ui/controls";
import { t } from "../../lib/i18n";
import { timeStrokeCenter } from "./TimeSelection";
import { fileEdgeAt, fractionAt, type Range } from "./model";
import { moveAnnotationBoundary } from "./annotation-boundary";

export type NudgeBoundary = (edge: 0 | 1, direction: -1 | 1) => boolean;
type Drag = { pointer: number; edge: 0 | 1; x: number; left: number; width: number; range: Range; view: Range; moved: boolean; latest: Range; target: HTMLDivElement };
/** Only previews render on animation frames; the annotation session receives a finished gesture. */
export function AnnotationBounds({ ref, onReveal, range, view, duration, sampleRate, minimumMs, stepMs, annotation, stacked, disabled, onPreview, onChange, onStart, onCancel }: {
  ref?: Ref<NudgeBoundary>; onReveal: (position: number) => void;
  range: Range; view: Range; duration: number; sampleRate: number; minimumMs: number; stepMs: number; annotation: boolean; stacked: boolean; disabled: boolean;
  onPreview: (range: Range | null) => void; onChange: (range: Range) => void; onStart: () => void; onCancel: () => void;
}) {
  const root = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null), frame = useRef<number | undefined>(undefined);
  const [tipEdge, setTipEdge] = useState<0 | 1 | null>(null);
  const callbacks = useRef({ onPreview, onChange, onStart }); callbacks.current = { onPreview, onChange, onStart };
  const clear = () => {
    const previous = drag.current; drag.current = null;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    if (previous?.target.hasPointerCapture(previous.pointer)) previous.target.releasePointerCapture(previous.pointer);
    if (previous?.moved) callbacks.current.onPreview(null);
  };
  useEffect(() => { window.addEventListener("blur", clear); return () => { window.removeEventListener("blur", clear); clear(); }; }, []);
  useEffect(() => { if (disabled) clear(); }, [disabled]);
  const move = (x: number) => {
    const d = drag.current; if (!d) return;
    if (!d.moved && Math.abs(x - d.x) < 4) return;
    if (!d.moved) { d.moved = true; callbacks.current.onStart(); }
    const offset = x - d.left;
    const time = fileEdgeAt(offset, d.width, d.view, duration) ??
      (d.view[0] + offset / d.width * (d.view[1] - d.view[0]));
    d.latest = moveAnnotationBoundary(d.range, d.edge, time, duration, sampleRate, minimumMs);
    if (frame.current === undefined) frame.current = requestAnimationFrame(() => { frame.current = undefined; if (drag.current) callbacks.current.onPreview(drag.current.latest); });
  };
  const step = Math.max(1, Math.round(stepMs * sampleRate / 1000)) / sampleRate;
  const adjust = (edge: 0 | 1, time: number) => {
    if (disabled || range[1] <= range[0]) return false;
    if (drag.current) return true;
    const next = moveAnnotationBoundary(range, edge, time, duration, sampleRate, minimumMs);
    if (next[edge] !== range[edge]) {
      onStart();
      onChange(next);
      onReveal(next[edge]);
    }
    // A clamped step at the file or minimum-duration limit must not seek.
    return true;
  };
  useImperativeHandle(ref, () => (edge, direction) => adjust(edge, range[edge] + direction * step));
  return <div className="annotation-bounds" ref={root} data-stacked={stacked || undefined}>
    {([0, 1] as const).map(edge => {
      const fraction = fractionAt(range[edge], view);
      if (fraction < 0 || fraction > 1) return null;
      const label = annotation ? t(edge === 0 ? "拖动标注起点" : "拖动标注终点") : t(edge === 0 ? "调整选区起点" : "调整选区终点");
      return <Tooltip key={edge} side={edge === 0 ? "left" : "right"} content={t(annotation ? "拖动或聚焦抓手后按左右键调整标注，每步 {0} 毫秒。Shift 加速 10 倍，修改后可试听、保存或取消。" : "拖动或聚焦抓手后按左右键调整选区，每步 {0} 毫秒。Shift 加速 10 倍。", [stepMs])}
        open={!disabled && tipEdge === edge}
        onOpenChange={open => {
          if (open && !drag.current) setTipEdge(edge);
          if (!open) setTipEdge(current => current === edge ? null : current);
        }}>
        <div role="slider" data-annotation-boundary="true" tabIndex={disabled ? -1 : 0} aria-disabled={disabled} aria-label={label}
        aria-valuenow={range[edge]} aria-valuemin={edge === 0 ? 0 : range[0] + minimumMs / 1000}
        aria-valuemax={edge === 0 ? range[1] - minimumMs / 1000 : duration} aria-valuetext={`${range[edge].toFixed(3)} s`}
        className="annotation-boundary-handle" data-edge={edge} style={{ left: timeStrokeCenter(fraction) }}
        onPointerDown={e => {
          e.stopPropagation(); if (disabled || e.button !== 0) return; e.preventDefault(); clear();
          e.currentTarget.focus({ preventScroll: true });
          setTipEdge(null);
          const bounds = root.current!.getBoundingClientRect(); if (!bounds.width) return;
          drag.current = { pointer: e.pointerId, edge, x: e.clientX, left: bounds.left, width: bounds.width, range, view, moved: false, latest: range, target: e.currentTarget };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => { e.stopPropagation(); if (!disabled && drag.current?.pointer === e.pointerId) move(e.clientX); }}
        onPointerUp={e => {
          e.stopPropagation(); if (drag.current?.pointer !== e.pointerId) return;
          move(e.clientX); const d = drag.current; clear();
          if (d?.moved && (d.latest[0] !== d.range[0] || d.latest[1] !== d.range[1])) callbacks.current.onChange(d.latest);
        }}
        onPointerCancel={clear} onLostPointerCapture={() => { if (drag.current) clear(); }}
        onKeyDown={e => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
          if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); if (drag.current) clear(); else onCancel(); return; }
          if (disabled || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
          e.stopPropagation(); e.preventDefault();
          const delta = (e.key === "ArrowLeft" ? -1 : 1) * step * (e.shiftKey ? 10 : 1);
          adjust(edge, e.key === "Home" ? 0 : e.key === "End" ? duration : range[edge] + delta);
        }}><span aria-hidden="true" /></div>
      </Tooltip>;
    })}
  </div>;
}
