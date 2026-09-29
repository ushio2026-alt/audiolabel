import { ShortcutSequence } from "./sequence";
import { handledNatively } from "./native-accelerators";
import { createContext, useContext, useEffect, type ReactNode } from "react";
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
export function useShortcut(id?: ActionId, label?: string) {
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
}: {
  items: MenuAction[];
  blocked: boolean;
}) {
  const bindings = useContext(Context);
  useEffect(() => {
    const sequence = new ShortcutSequence();
    const reset = () => sequence.reset();
    const key = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (blocked || e.isComposing || e.defaultPrevented) {
        reset();
        return;
      }
      if (
        e.target instanceof Element &&
        e.target.closest(
          'input,textarea,select,[role="combobox"],[role="slider"],[role="dialog"],[role="menu"],[contenteditable="true"]',
        )
      )
        return;
      if (
        e.target instanceof Element &&
        e.target.closest("button") &&
        !sequence.isPending(performance.now()) &&
        ["Space", "Enter"].includes(e.code) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      )
        return;
      const binding = captureBinding(e);
      if (!binding) return;
      const result = sequence.feed(
        binding,
        items
          .filter((i) => i.id && !i.disabled)
          .map((i) => ({
            id: i.id!,
            binding: normalizeBinding(bindings[i.id!]) ?? "",
          })),
        performance.now(),
      );
      if (result.handled) {
        if (!handledNatively(binding)) {
          e.preventDefault();
          if (result.action)
            items.find((i) => i.id === result.action)?.action();
        }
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
  }, [items, blocked, bindings]);
  return null;
}
