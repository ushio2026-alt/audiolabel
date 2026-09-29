// Only explicit panel toggles animate. Dragging cancels motion and measures immediately.
const settledEvent = "audiolabel:panel-settled";
const active = new Map<HTMLElement, Set<() => void>>();
export function prefersReducedMotion() {
  return document.documentElement.dataset.reducedMotion === "true" ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}
export function finishPanelMotion(group: HTMLElement) {
  for (const finish of [...(active.get(group) ?? [])]) finish();
}
export function beginPanelMotion(group: HTMLElement, done: () => void) {
  const owners = active.get(group) ?? new Set();
  active.set(group, owners);
  group.dataset.panelMotion = "true";
  const duration = parseFloat(getComputedStyle(group).getPropertyValue("--motion-panel")) || 180;
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    observer.disconnect();
    media?.removeEventListener("change", preferenceChanged);
    owners.delete(finish);
    if (!owners.size) {
      active.delete(group);
      delete group.dataset.panelMotion;
      group.dispatchEvent(new Event(settledEvent, { bubbles: true }));
    }
    done();
  };
  const preferenceChanged = () => { if (prefersReducedMotion()) finish(); };
  const observer = new MutationObserver(preferenceChanged);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduced-motion"] });
  media?.addEventListener("change", preferenceChanged);
  owners.add(finish);
  const timer = setTimeout(finish, duration + 32);
  return finish;
}

/** Coalesce animated layout frames; normal resize and pointer dragging remain immediate. */
export function observeSettledSize(elements: HTMLElement[], measure: () => void) {
  const run = () => {
    if (!elements.some(element => element.closest('[data-panel-motion="true"]'))) measure();
  };
  const settled = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLElement && elements.some(element => target.contains(element))) run();
  };
  const observer = new ResizeObserver(run);
  elements.forEach(element => observer.observe(element));
  document.addEventListener(settledEvent, settled);
  run();
  return () => { observer.disconnect(); document.removeEventListener(settledEvent, settled); };
}
