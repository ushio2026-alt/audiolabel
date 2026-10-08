import { useEffect, useState, type RefObject } from "react";
import { prefersReducedMotion } from "./panel-motion";

/** Media may animate only while visible and allowed by both motion preferences. */
export function useMotionPlayback(host: RefObject<HTMLElement | null>, enabled: boolean) {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!enabled || !host.current) { setPlaying(false); return; }
    let visible = false;
    const update = () => setPlaying(visible && !document.hidden && !prefersReducedMotion());
    const observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; update(); });
    const mutation = new MutationObserver(update);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    observer.observe(host.current);
    mutation.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduced-motion"] });
    media.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect(); mutation.disconnect();
      media.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [host, enabled]);
  return enabled && playing;
}
