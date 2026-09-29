const navigationKeys = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
]);
const keyboardWidgets = [
  '[role="slider"]', '[role="separator"]', '[role="tab"]',
  '[role="menu"]', '[role="menubar"]', '[role="listbox"]',
  '[role="radiogroup"]', '[role="combobox"]', '[role="tree"]', '[role="grid"]',
].join(",");

/**
 * Browsers may turn a pointer-focused panel/button :focus-visible on ANY key.
 * Keep that focus quiet until navigation, or a keyboard action moves focus.
 * Capture also covers portals and controls that stop event propagation.
 * No blur, preventDefault, React state, or per-frame/per-control listeners.
 */
export function installFocusVisibility(doc: Document) {
  let keyboard = true;
  const show = (value: boolean) => {
    doc.documentElement.setAttribute("data-focus-origin", value ? "keyboard" : "pointer");
  };
  const pointer = () => { keyboard = false; show(false); };
  const key = (event: KeyboardEvent) => {
    if (event.isComposing || ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    keyboard = true;
    if (!event.metaKey && !event.ctrlKey && !event.altKey && (
      event.key === "Tab" ||
      (navigationKeys.has(event.key) && doc.activeElement?.closest(keyboardWidgets))
    )) show(true);
  };
  const focus = () => show(keyboard);
  const options = { capture: true };
  show(true);
  doc.addEventListener("pointerdown", pointer, options);
  doc.addEventListener("keydown", key, options);
  doc.addEventListener("focusin", focus, options);
  return () => {
    doc.removeEventListener("pointerdown", pointer, options);
    doc.removeEventListener("keydown", key, options);
    doc.removeEventListener("focusin", focus, options);
    doc.documentElement.removeAttribute("data-focus-origin");
  };
}
