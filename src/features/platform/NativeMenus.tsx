import {
  nativeAccelerator,
  sequenceChords,
  replaceNativeAccelerators,
} from "../shortcuts/native-accelerators";
import { bindingParts, nativeShortcuts } from "../shortcuts/shortcuts";
import { t } from "../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Menu, type MenuOptions } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { menuLeaves, type MenuAction } from "../../components/ui/Menubar";
import { errorText, native } from "../../lib/desktop";
export type AppMenu = {
  label: string;
  items: MenuAction[];
}[];
let pending: Promise<void> = Promise.resolve();
let current: Menu | undefined;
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
  const structure = JSON.stringify(menus);
  useEffect(() => {
    if (!native || platform !== "macos") return;
    let disposed = false;
    pending = pending
      .catch(() => {})
      .then(async () => {
        if (disposed) return;
        const descriptor = JSON.parse(structure) as AppMenu;
        const sequenceSteps = sequenceChords(
          descriptor
            .flatMap((m) => menuLeaves(m.items))
            .map((i) => i.shortcut ?? ""),
        );
        const buildItems = (
          entries: MenuAction[],
          live: () => MenuAction[],
        ): NonNullable<MenuOptions["items"]> =>
          entries.flatMap((item, index) => {
            const latest = () => {
              const value = live()[index];
              return value?.label === item.label && !value.disabled
                ? value
                : undefined;
            };
            return [
              ...(item.separatorBefore ? [{ item: "Separator" as const }] : []),
              item.children
                ? {
                    text: item.label,
                    enabled: !item.disabled,
                    items: buildItems(
                      item.children,
                      () => latest()?.children ?? [],
                    ),
                  }
                : {
                    text:
                      item.shortcut &&
                      !nativeAccelerator(item.shortcut, sequenceSteps)
                        ? `${item.label}    ${bindingParts(item.shortcut).join(" ")}`
                        : item.label,
                    accelerator:
                      !editing && item.shortcut
                        ? nativeAccelerator(item.shortcut, sequenceSteps)
                        : undefined,
                    enabled: !item.disabled,
                    ...(item.checked === undefined
                      ? {}
                      : { checked: item.checked }),
                    action: () => {
                      // Menu replacement is async; an old accelerator must not
                      // execute a command while the user is recording a key.
                      if (document.activeElement?.closest('[data-shortcut-recorder]')) return;
                      latest()?.action();
                    },
                  },
            ];
          });
        const items: MenuOptions["items"] = [
          {
            text: "AudioLabel",
            items: [
              {
                item: { About: { name: __APP_NAME__, version: __APP_VERSION__ } },
                text: t("关于 AudioLabel"),
              },
              { item: "Separator" },
              {
                text: t("设置…"),
                enabled: !descriptor
                  .flatMap((m) => menuLeaves(m.items))
                  .find((i) => i.label === t("设置…"))?.disabled,
                action: () =>
                  actions.current
                    .flatMap((m) => menuLeaves(m.items))
                    .find((i) => i.label === t("设置…") && !i.disabled)
                    ?.action(),
              },
              { item: "Services", text: t("服务") },
              { item: "Hide", text: t("隐藏 AudioLabel") },
              { item: "HideOthers", text: t("隐藏其他应用") },
              { item: "ShowAll", text: t("显示全部") },
              { item: "Separator" },
              {
                text: t("退出 AudioLabel"),
                accelerator: nativeShortcuts.quit,
                action: () => {
                  void getCurrentWindow()
                    .close()
                    .catch((e) => fail.current(errorText(e)));
                },
              },
            ],
          },
          ...descriptor.map((m, mi) => ({
            text: m.label,
            items: [
              ...(m.label === t("编辑")
                ? [
                    { item: "Cut" as const, text: t("剪切") },
                    { item: "Copy" as const, text: t("拷贝") },
                    { item: "Paste" as const, text: t("粘贴") },
                    { item: "SelectAll" as const, text: t("全选文本") },
                    { item: "Separator" as const },
                  ]
                : []),
              ...buildItems(m.items, () => actions.current[mi]?.items ?? []),
            ],
          })),
        ];
        const next = await Menu.new({ items });
        if (disposed) {
          await next.close();
          return;
        }
        try {
          await next.setAsAppMenu();
          replaceNativeAccelerators(
            editing
              ? []
              : descriptor
                  .flatMap((m) => menuLeaves(m.items))
                  .filter(
                    (i) =>
                      !i.disabled &&
                      i.shortcut &&
                      nativeAccelerator(i.shortcut, sequenceSteps),
                  )
                  .map((i) => i.shortcut!),
          );
          const previous = current;
          current = next;
          await previous?.close();
        } catch (e) {
          await next.close();
          throw e;
        }
      })
      .catch((e) => {
        if (!disposed) fail.current(errorText(e));
      });
    return () => {
      disposed = true;
    };
  }, [structure, platform, editing]);
  return null;
}
