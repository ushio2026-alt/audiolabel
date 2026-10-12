import {
  nativeAccelerator,
  sequenceChords,
} from "../shortcuts/native-accelerators";
import { bindingParts, nativeShortcuts } from "../shortcuts/shortcuts";
import { t } from "../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { NativeMenuSession, nativeMenuBridge, type NativeMenuNode } from "./native-menu-session";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { menuLeaves, type MenuAction } from "../../components/ui/Menubar";
import { errorText, native } from "../../lib/desktop";
export type AppMenu = {
  label: string;
  items: MenuAction[];
}[];
export function NativeMenus({
  menus,
  platform,
  onError,
}: {
  menus: AppMenu;
  platform: string;
  onError: (s: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const update = () =>
      setEditing(
        !!document.activeElement?.closest(
          'input,textarea,select,[role="combobox"],[role="slider"],[role="dialog"],[contenteditable="true"],[data-shortcut-recorder]',
        ),
      );
    const blur = () => queueMicrotask(update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", blur);
    update();
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", blur);
    };
  }, []);
  const actions = useRef(menus);
  actions.current = menus;
  const fail = useRef(onError);
  fail.current = onError;
  const session = useRef<NativeMenuSession | null>(null);
  const structure = JSON.stringify(menus);
  useEffect(() => {
    if (!native || platform !== "macos") return;
    const next = new NativeMenuSession(nativeMenuBridge, error => fail.current(error));
    session.current = next;
    return () => { session.current = null; void next.dispose(); };
  }, [platform]);
  useEffect(() => {
    if (!session.current) return;
    const descriptor = JSON.parse(structure) as AppMenu;
    const leaves = descriptor.flatMap(menu => menuLeaves(menu.items));
    const sequenceSteps = sequenceChords(leaves.map(item => item.shortcut ?? ""));
    const callbacks = new Map<string, () => void>();
    const predefined = (id: string, kind: NonNullable<NativeMenuNode["predefined"]>, text = ""): NativeMenuNode =>
      ({ id, text, enabled: true, predefined: kind });
    const buildItems = (entries: MenuAction[], live: () => MenuAction[], prefix: string): NativeMenuNode[] =>
      entries.flatMap((item, index) => {
        const id = `${prefix}.${index}`;
        const latest = () => {
          const value = live()[index];
          return value?.label === item.label && value.id === item.id && !value.disabled ? value : undefined;
        };
        const node: NativeMenuNode = { id, text: item.label, enabled: !item.disabled };
        if (item.children) node.items = buildItems(item.children, () => latest()?.children ?? [], id);
        else {
          if (item.shortcut) {
            const accelerator = nativeAccelerator(item.shortcut, sequenceSteps);
            if (!accelerator) node.text += `    ${bindingParts(item.shortcut).join(" ")}`;
            if (!editing) node.accelerator = accelerator;
          }
          node.checked = item.checked;
          callbacks.set(id, () => {
            if (!document.activeElement?.closest('[data-shortcut-recorder]')) latest()?.action();
          });
        }
        return [...(item.separatorBefore ? [predefined(`${id}.separator`, "separator")] : []), node];
      });
    callbacks.set("app.settings", () => actions.current.flatMap(menu => menuLeaves(menu.items))
      .find(item => item.label === t("设置…") && !item.disabled)?.action());
    callbacks.set("app.quit", () => { void getCurrentWindow().close().catch(error => fail.current(errorText(error))); });
    const nodes: NativeMenuNode[] = [
      { id: "app", text: "AudioLabel", enabled: true, items: [
        predefined("app.about", "about", t("关于 AudioLabel")),
        predefined("app.separator.1", "separator"),
        { id: "app.settings", text: t("设置…"), enabled: !leaves.find(item => item.label === t("设置…"))?.disabled },
        predefined("app.services", "services", t("服务")),
        predefined("app.hide", "hide", t("隐藏 AudioLabel")),
        predefined("app.hideOthers", "hideOthers", t("隐藏其他应用")),
        predefined("app.showAll", "showAll", t("显示全部")),
        predefined("app.separator.2", "separator"),
        { id: "app.quit", text: t("退出 AudioLabel"), enabled: true, accelerator: nativeShortcuts.quit },
      ] },
      ...descriptor.map((menu, index) => ({ id: `menu.${index}`, text: menu.label, enabled: true, items: [
        ...(menu.label === t("编辑") ? [
          predefined(`edit.${index}.cut`, "cut", t("剪切")),
          predefined(`edit.${index}.copy`, "copy", t("拷贝")),
          predefined(`edit.${index}.paste`, "paste", t("粘贴")),
          predefined(`edit.${index}.selectAll`, "selectAll", t("全选文本")),
          predefined(`edit.${index}.separator`, "separator"),
        ] : []),
        ...buildItems(menu.items, () => actions.current[index]?.items ?? [], `menu.${index}`),
      ] })),
    ];
    session.current.update({ nodes, actions: callbacks, accelerators: editing ? [] : leaves
      .filter(item => !item.disabled && item.shortcut && nativeAccelerator(item.shortcut, sequenceSteps))
      .map(item => item.shortcut!) });
  }, [structure, platform, editing]);
  return null;
}
