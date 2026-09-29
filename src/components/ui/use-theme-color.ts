import { useSyncExternalStore } from "react";
function subscribe(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "data-theme"],
  });
  return () => observer.disconnect();
}
/** Observe resolved theme tokens after root layout effects, including theme changes. */
export function useThemeColor(token: string) {
  return useSyncExternalStore(
    subscribe,
    () =>
      getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    () => "#808080",
  );
}

export function useInterfaceFont(selector = "body") {
  return useSyncExternalStore(
    subscribe,
    () =>
      getComputedStyle(document.querySelector(selector) ?? document.body)
        .font,
    () => "",
  );
}
