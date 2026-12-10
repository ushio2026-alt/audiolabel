import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

/** WebViews differ on horizontal wheel scrolling inside text controls. Keep
 * the caret in place and leave vertical scroll and pinch zoom to the host. */
export function useTextScroll<T extends HTMLInputElement | HTMLTextAreaElement>(ref?: Ref<T>) {
  const element = useRef<T>(null);
  useImperativeHandle(ref, () => element.current!, []);
  useEffect(() => {
    const input: HTMLElement | null = element.current;
    if (!input) return;
    const scroll = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey ||
          !event.deltaX || Math.abs(event.deltaX) < Math.abs(event.deltaY) ||
          input.scrollWidth <= input.clientWidth) return;
      const unit = event.deltaMode === 1 ? parseFloat(getComputedStyle(input).fontSize)
        : event.deltaMode === 2 ? input.clientWidth : 1;
      input.scrollLeft += event.deltaX * unit;
      event.preventDefault();
      event.stopPropagation();
    };
    input.addEventListener("wheel", scroll, { passive: false });
    return () => input.removeEventListener("wheel", scroll);
  }, []);
  return element;
}
