import { useEffect, useRef, useState } from "react";

/** Audio-local pixel resizing: pointer capture owns the gesture, not document listeners. */
export function AudioDivider({
  label,
  controls,
  value,
  min,
  max,
  resetValue,
  onChange,
  channel = false,
}: {
  label: string;
  controls: string;
  value: number;
  min: number;
  max: number;
  resetValue: number;
  onChange: (value: number) => void;
  channel?: boolean;
}) {
  const gesture = useRef<{
    y: number;
    value: number;
    scroll: HTMLElement | null;
  } | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const clamp = (next: number) => Math.max(min, Math.min(max, next));
  const cancelFrame = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  };
  useEffect(() => cancelFrame, []);
  const position = (clientY: number) => {
    const start = gesture.current!;
    return clamp(
      start.value + clientY + (start.scroll?.scrollTop ?? 0) - start.y,
    );
  };
  const cancel = () => {
    cancelFrame();
    if (gesture.current) onChange(gesture.current.value);
    gesture.current = null;
    setDragging(false);
  };
  return (
    <div
      className={`audio-divider${channel ? " audio-channel-divider" : ""}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-controls={controls}
      aria-orientation="horizontal"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      aria-valuetext={`${Math.round(value)} px`}
      data-dragging={dragging || undefined}
      onPointerDown={(e) => {
        if (e.button !== 0 || gesture.current) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        const scroll = e.currentTarget.closest<HTMLElement>(".plot-row");
        gesture.current = {
          y: e.clientY + (scroll?.scrollTop ?? 0),
          value,
          scroll,
        };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!gesture.current) return;
        e.stopPropagation();
        const next = position(e.clientY);
        cancelFrame();
        frame.current = requestAnimationFrame(() => {
          frame.current = undefined;
          onChange(next);
        });
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (!gesture.current) return;
        cancelFrame();
        onChange(position(e.clientY));
        gesture.current = null;
        setDragging(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={(e) => {
        e.stopPropagation();
        cancel();
      }}
      onLostPointerCapture={(e) => {
        e.stopPropagation();
        if (gesture.current) cancel();
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onChange(clamp(resetValue));
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "Escape" && gesture.current) {
          e.preventDefault();
          e.stopPropagation();
          cancel();
          return;
        }
        const step = e.shiftKey ? 40 : 10;
        const next =
          e.key === "ArrowUp"
            ? value - step
            : e.key === "ArrowDown"
              ? value + step
              : e.key === "Home"
                ? min
                : e.key === "End"
                  ? max
                  : undefined;
        if (next === undefined) return; // Space and other application shortcuts keep bubbling.
        e.preventDefault();
        e.stopPropagation();
        onChange(clamp(next));
      }}
    />
  );
}
