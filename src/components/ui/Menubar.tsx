import { Fragment } from "react";
import type { ActionId } from "../../features/shortcuts/actions";
import { ShortcutKeys } from "./kbd";
import { Separator } from "./separator";
import * as Primitive from "@radix-ui/react-menubar";
import { Check, ChevronRight } from "lucide-react";
export type MenuAction = {
  id?: ActionId | `quick:${string}`;
  children?: MenuAction[];
  wideSubmenu?: boolean;
  separatorBefore?: boolean;
  label: string;
  action: () => void;
  disabled?: boolean;
  checked?: boolean;
  shortcut?: string;
};
export function Menubar({
  menus,
}: {
  menus: { label: string; items: MenuAction[] }[];
}) {
  return (
    <Primitive.Root className="menubar">
      {menus.map((menu) => (
        <Primitive.Menu key={menu.label}>
          <Primitive.Trigger className="menu-trigger">
            {menu.label}
          </Primitive.Trigger>
          <Primitive.Portal>
            <Primitive.Content
              className="menu-content"
              align="start"
              sideOffset={3}
            >
              <MenuItems items={menu.items} />
            </Primitive.Content>
          </Primitive.Portal>
        </Primitive.Menu>
      ))}
    </Primitive.Root>
  );
}

function MenuItems({ items }: { items: MenuAction[] }) {
  return (
    <>
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separatorBefore && (
            <Primitive.Separator asChild>
              <Separator />
            </Primitive.Separator>
          )}
          {item.children ? (
            <Primitive.Sub>
              <Primitive.SubTrigger
                className="menu-item"
                disabled={item.disabled}
              >
                {item.label}
                <ChevronRight className="menu-sub-arrow" size={14} />
              </Primitive.SubTrigger>
              <Primitive.Portal>
                <Primitive.SubContent
                  className="menu-content menu-sub-content"
                  data-wide={item.wideSubmenu || undefined}
                  sideOffset={4}
                  collisionPadding={8}
                >
                  <MenuItems items={item.children} />
                </Primitive.SubContent>
              </Primitive.Portal>
            </Primitive.Sub>
          ) : item.checked === undefined ? (
            <Primitive.Item
              className="menu-item"
              key={item.label}
              disabled={item.disabled}
              onSelect={item.action}
            >
              {item.label}
              <ShortcutKeys binding={item.shortcut} />
            </Primitive.Item>
          ) : (
            <Primitive.CheckboxItem
              className="menu-item menu-item-check"
              key={item.label}
              checked={item.checked}
              disabled={item.disabled}
              onCheckedChange={item.action}
            >
              <Primitive.ItemIndicator className="menu-check">
                <Check size={12} />
              </Primitive.ItemIndicator>
              {item.label}
              <ShortcutKeys binding={item.shortcut} />
            </Primitive.CheckboxItem>
          )}
        </Fragment>
      ))}
    </>
  );
}

/** Flatten executable leaves for command search and native shortcut registration. */
export function menuLeaves(items: MenuAction[]): MenuAction[] {
  return items.flatMap((item) =>
    item.children
      ? menuLeaves(item.children).map((child) => ({
          ...child,
          disabled: item.disabled || child.disabled,
        }))
      : [item],
  );
}

/** Blocking a modal must never mutate the commands used inside that modal. */
export function blockMenus(menus: { label: string; items: MenuAction[] }[], blocked: boolean) {
  const block = (item: MenuAction): MenuAction => ({ ...item, disabled: blocked || item.disabled,
    ...(item.children ? { children: item.children.map(block) } : {}) });
  return menus.map((menu) => ({ ...menu, items: menu.items.map(block) }));
}

/** Apply bindings to actual nodes, including nested commands, before menu snapshots. */
export function bindMenuShortcuts(items: MenuAction[], bindings: Partial<Record<NonNullable<MenuAction["id"]>, string>>) {
  for (const item of items) {
    if (item.id) item.shortcut = bindings[item.id];
    if (item.children) bindMenuShortcuts(item.children, bindings);
  }
}
