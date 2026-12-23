import { ShortcutSequence } from "./sequence";
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { actions, type ActionId } from "./actions";
import {
  captureBinding,
  normalizeBinding,
  resolveBindings,
  type Bindings,
} from "./shortcuts";
import { t } from "../../lib/i18n";
import type { MenuAction } from "../../components/ui/Menubar";
const Context = createContext<Bindings>(resolveBindings());
export function ShortcutProvider({
  bindings,
  children,
}: {
  bindings: Bindings;
  children: ReactNode;
}) {
  return <Context.Provider value={bindings}>{children}</Context.Provider>;
}
export function useShortcut(id?: ActionId | `quick:${string}`, label?: string) {
  const bindings = useContext(Context);
  const action =
    id ??
    actions.find(
      (a) => t(a.label).replace(/…$/, "") === label?.replace(/…$/, ""),
    )?.id;
  return action ? bindings[action] : "";
}
export function KeyboardActions({
  items,
  blocked,
  onSelectionArrow,
  scope,
}: {
  items: MenuAction[];
  blocked: boolean;
  scope?: string;
  onSelectionArrow?: (edge: 0 | 1, direction: -1 | 1) => boolean;
}) {
  const bindings = useContext(Context);
  // Renders replace menu callbacks even when the user is partway through a sequence.
  const bindingKey = JSON.stringify(bindings);
  // Explicit shortcuts and sequence prefixes take priority over contextual arrows.
  const reserved = useMemo(() => new Set(Object.entries(bindings)
    .filter(([id, value]) => !(id === "rewind" && value === "ArrowLeft") && !(id === "forward" && value === "ArrowRight"))
    .map(([, value]) => value?.split(" ")[0])), [bindings]);
  const sequence = useMemo(() => new ShortcutSequence(), [bindingKey, scope, blocked]);
  useEffect(() => {
    const reset = () => sequence.reset();
    const key = (e: KeyboardEvent) => {
      if (blocked || e.isComposing || e.defaultPrevented) {
        reset();
        return;
      }
      if (e.target instanceof Element && e.target.closest('[data-shortcut-recorder]')) {
        reset();
        return;
      }
      if (scope && (!(e.target instanceof Element) ||
        !e.target.closest('[role="dialog"]')?.matches(scope))) return;
      const editing = e.target instanceof Element && !!e.target.closest(
        scope
          ? 'input,textarea,select,[role="combobox"],[role="slider"]:not([data-annotation-boundary]),[role="menu"],[contenteditable="true"]'
          : 'input,textarea,select,[role="combobox"],[role="slider"]:not([data-annotation-boundary]),[role="dialog"],[role="menu"],[contenteditable="true"]',
      );
      // In a template text field, a Cmd/Ctrl prefix may be followed by plain keys.
      // A mismatched continuation must go back to ordinary text entry.
      const continuationOnly = editing && !e.ctrlKey && !e.metaKey;
      if (editing && (!scope || (continuationOnly && !sequence.isPending(performance.now())))) return;
      if (
        e.target instanceof Element &&
        e.target.closest("button") &&
        !sequence.isPending(performance.now()) &&
        ["Space", "Enter"].includes(e.code) &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      )
        return;
      const binding = captureBinding(e);
      if (!binding) return;
      if (onSelectionArrow && !editing && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (e.code === "ArrowLeft" || e.code === "ArrowRight") &&
          !reserved.has(binding) && !sequence.isPending(performance.now()) &&
          onSelectionArrow(e.shiftKey ? 1 : 0, e.code === "ArrowLeft" ? -1 : 1)) {
        e.preventDefault();
        return;
      }
      if (e.repeat) {
        if (
          items.some(
            (i) =>
              i.id &&
              !i.disabled &&
              normalizeBinding(bindings[i.id] ?? "")?.split(" ").includes(binding),
          )
        )
          e.preventDefault();
        return;
      }
      const result = sequence.feed(
        binding,
        items
          .filter((i) => i.id && !i.disabled)
          .map((i) => ({
            id: i.id!,
            binding: normalizeBinding(bindings[i.id!] ?? "") ?? "",
          })),
        performance.now(),
        !continuationOnly,
      );
      if (result.handled) {
        e.preventDefault();
        // AppKit may pass a registered menu chord through to WKWebView. Once
        // delivered here, cancel its default action and run the web command.
        if (result.action) items.find(i => i.id === result.action)?.action();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("blur", reset);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("focusin", reset);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", reset);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("focusin", reset);
    };
  }, [items, blocked, bindings, scope, sequence, reserved, onSelectionArrow]);
  return null;
}
