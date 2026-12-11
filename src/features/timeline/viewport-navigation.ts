import { constrainView, type Range } from "./model";

export type ViewportPreferences = {
  wheelZoom: "direct" | "modifier" | "pinch";
  analysisDelayMs: number;
  selectionPadding: number;
  playheadFocus: "start" | "center" | "end";
};
export const defaultViewportPreferences: ViewportPreferences = {
  wheelZoom: "direct", analysisDelayMs: 40, selectionPadding: 0, playheadFocus: "end",
};

/** Keep the time under the pointer fixed, except where file boundaries constrain it. */
export function zoomAt(view: Range, factor: number, anchor: number, duration: number): Range {
  if (!Number.isFinite(factor) || factor <= 0 || !Number.isFinite(anchor)) return view;
  const fraction = Math.max(0, Math.min(1, anchor));
  const width = Math.min(duration, Math.max(Math.min(0.01, duration), (view[1] - view[0]) * factor));
  const start = view[0] + (view[1] - view[0]) * fraction - width * fraction;
  return constrainView(start, start + width, duration);
}

/** Page on a crossing or a playback restart. Manual pans can stay ahead or behind the playing region. */
export function followPlayheadView(view: Range, previous: number | null, position: number, duration: number): Range {
  if (view[0] === 0 && view[1] >= duration) return view;
  const restart = previous === null || position < previous;
  const crossedRight = position >= view[1] && view[1] < duration && (restart || previous < view[1]);
  if (!crossedRight && !(restart && position < view[0])) return view;
  const width = view[1] - view[0];
  const left = Math.max(0, Math.min(position, duration - width));
  return [left, left + width];
}

/** Keep a navigated annotation visible without zooming in on short selections. */
export function revealAnnotationView(view: Range, selection: Range, duration: number): Range {
  if (!selection.every(Number.isFinite) || selection[1] < selection[0]) return view;
  const start = Math.max(0, Math.min(duration, selection[0]));
  const end = Math.max(0, Math.min(duration, selection[1]));
  if (start >= view[0] && end <= view[1]) return view;
  const width = Math.max(view[1] - view[0], end - start);
  const left = start - (width - (end - start)) / 2;
  return constrainView(left, left + width, duration);
}

/** Focus changes only the viewport; selection and playback remain untouched. */
export function focusView(view: Range, selection: Range, position: number, duration: number, preferences: ViewportPreferences): Range {
  if (selection.every(Number.isFinite) && selection[1] > selection[0]) {
    const padding = Math.max(0, preferences.selectionPadding);
    // Clamp each edge independently: do not borrow missing padding from the other side.
    return constrainView(Math.max(0, selection[0] - padding), Math.min(duration, selection[1] + padding), duration);
  }
  const cursor = Number.isFinite(position) ? Math.max(0, Math.min(duration, position)) : 0;
  if (preferences.playheadFocus === "start") return constrainView(0, cursor, duration);
  if (preferences.playheadFocus === "end") return constrainView(cursor, duration, duration);
  const half = (view[1] - view[0]) / 2;
  return constrainView(cursor - half, cursor + half, duration);
}

type GestureEvent = Event & { scale: number; clientX?: number };
type NavigationOptions = {
  duration: number;
  read: () => Range;
  write: (view: Range) => void;
  allowed: () => boolean;
  bounds: () => { left: number; width: number };
  wheelZoom: ViewportPreferences["wheelZoom"];
};

/** One pending frame, no gesture queue; listeners and pending work belong to this binding. */
export function bindViewportGestures(element: HTMLElement, options: NavigationOptions) {
  let pending: Range | undefined;
  let frame: number | undefined;
  let pinch: { scale: number; anchor: number } | undefined;
  let pointerActive = false;
  let precisionUntil = 0;
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    pending = undefined;
    pinch = undefined;
  };
  const schedule = (view: Range) => {
    pending = view;
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const next = pending;
      pending = undefined;
      if (next && !pointerActive && options.allowed()) options.write(next);
    });
  };
  const ignored = (event: Event) => event.target instanceof Element && !!event.target.closest(
    'button,input,select,textarea,[role="slider"],[role="separator"],[role="menu"],.channel-label,.amplitude-axis,.selection-actions',
  );
  const anchorAt = (x?: number) => {
    const bounds = options.bounds();
    return x !== undefined && Number.isFinite(x) && bounds.width > 0
      ? Math.max(0, Math.min(1, (x - bounds.left) / bounds.width)) : 0.5;
  };
  const wheel = (event: WheelEvent) => {
    if (pointerActive || !options.allowed() || ignored(event) || event.altKey || !event.cancelable) return;
    const mode = event.deltaMode;
    const unit = mode === 1 ? 16 : mode === 2 ? Math.max(1, options.bounds().width) : 1;
    const dx = event.deltaX * unit, dy = event.deltaY * unit;
    if (![dx, dy].every(Number.isFinite) || (dx === 0 && dy === 0)) return;
    // WheelEvent has no device identity. Preserve precision scrolling; recognize
    // line/page units, conventional detents and accelerated legacy mouse wheels.
    const legacy = event as WheelEvent & { wheelDeltaY?: number };
    const wheelDelta = Number.isFinite(legacy.wheelDeltaY) && legacy.wheelDeltaY !== 0 ? legacy.wheelDeltaY : undefined;
    const now = performance.now();
    const detent = mode !== 0 || (dx === 0 && (
      (wheelDelta !== undefined && Math.abs(wheelDelta + event.deltaY * 3) > 1)
      || (wheelDelta === undefined && Math.abs(event.deltaY) >= 100 && event.deltaY % 100 === 0)
      || (wheelDelta === undefined && Math.abs(event.deltaY) >= 120 && event.deltaY % 120 === 0)
    ));
    const mouse = mode !== 0 || (detent && now >= precisionUntil);
    if (!detent && !event.ctrlKey && !event.metaKey) precisionUntil = now + 180;
    const modified = event.ctrlKey || event.metaKey;
    const pinchWheel = event.ctrlKey && !mouse;
    const horizontal = !modified && (event.shiftKey || Math.abs(dx) > Math.abs(dy));
    if (!horizontal && !pinchWheel && (
      options.wheelZoom === "pinch" || (!modified && (options.wheelZoom !== "direct" || !mouse))
    )) return;
    event.preventDefault();
    // WebKit may send both gesture and wheel events for the same pinch.
    if (pinch) return;
    const view = pending ?? options.read();
    if (horizontal) {
      const delta = (event.shiftKey && Math.abs(dy) > Math.abs(dx) ? dy : dx)
        / Math.max(1, options.bounds().width) * (view[1] - view[0]);
      schedule(constrainView(view[0] + delta, view[1] + delta, options.duration));
    } else {
      schedule(zoomAt(view, Math.exp(Math.max(-1, Math.min(1, dy * (modified ? 0.01 : 0.002)))), anchorAt(event.clientX), options.duration));
    }
  };
  const start = (raw: Event) => {
    if (pointerActive || !options.allowed() || ignored(raw) || !raw.cancelable) return;
    raw.preventDefault();
    const event = raw as GestureEvent;
    pinch = { scale: Number.isFinite(event.scale) && event.scale > 0 ? event.scale : 1, anchor: anchorAt(event.clientX) };
  };
  const change = (raw: Event) => {
    if (!pinch || !options.allowed()) return;
    raw.preventDefault();
    const scale = (raw as GestureEvent).scale;
    if (!Number.isFinite(scale) || scale <= 0) return;
    schedule(zoomAt(pending ?? options.read(), pinch.scale / scale, pinch.anchor, options.duration));
    pinch.scale = scale;
  };
  const end = (event: Event) => { if (pinch) event.preventDefault(); pinch = undefined; };
  const down = () => { cancel(); pointerActive = true; };
  const up = () => { pointerActive = false; };
  const blur = () => { cancel(); up(); };
  element.addEventListener("wheel", wheel, { passive: false });
  element.addEventListener("gesturestart", start, { passive: false });
  element.addEventListener("gesturechange", change, { passive: false });
  element.addEventListener("gestureend", end, { passive: false });
  element.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  window.addEventListener("blur", blur);
  return {
    cancel,
    isInteracting: () => pointerActive || !!pinch,
    dispose() {
      cancel();
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("gesturestart", start);
      element.removeEventListener("gesturechange", change);
      element.removeEventListener("gestureend", end);
      element.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("blur", blur);
    },
  };
}
