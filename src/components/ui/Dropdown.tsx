import { Fragment } from "react";
import { Check, ChevronRight } from "lucide-react";
import type { ActionId } from "../../features/shortcuts/actions";
import { useShortcut } from "../../features/shortcuts/ShortcutContext";
import { ShortcutKeys } from "./kbd";
import { Separator } from "./separator";
function ItemShortcut({ id, label }: { id?: ActionId; label: string }) {
  return <ShortcutKeys binding={useShortcut(id, label)} />;
}
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ReactNode } from "react";
import { IconButton } from "./controls";
export type DropdownItem = {
  key?: string; id?: ActionId; separatorBefore?: boolean; label: string; action: () => void;
  disabled?: boolean; checked?: boolean; icon?: ReactNode; children?: DropdownItem[];
};
export function Dropdown({
  label,
  icon,
  items,
  side = "bottom",
  disabled = false,
  onCloseAutoFocus,
  showShortcuts = true,
}: {
  label: string;
  icon: ReactNode;
  items: DropdownItem[];
  side?: "bottom" | "right";
  disabled?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  showShortcuts?: boolean;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton label={label} disabled={disabled}>
          {icon}
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu-content"
          side={side}
          align="start"
          sideOffset={5}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <DropdownItems items={items} showShortcuts={showShortcuts} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function DropdownItems({ items, showShortcuts }: { items: DropdownItem[]; showShortcuts: boolean }) {
  return <>
          {items.map((item) => (
            <Fragment key={item.key ?? item.label}>
              {item.separatorBefore && (
                <DropdownMenu.Separator asChild>
                  <Separator />
                </DropdownMenu.Separator>
              )}
              {item.children ? <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className="menu-item" disabled={item.disabled}>{item.label}<ChevronRight size={14} className="menu-sub-arrow" /></DropdownMenu.SubTrigger>
                <DropdownMenu.Portal><DropdownMenu.SubContent className="menu-content menu-sub-content" sideOffset={4} collisionPadding={8}>
                  <DropdownItems items={item.children} showShortcuts={showShortcuts} />
                </DropdownMenu.SubContent></DropdownMenu.Portal>
              </DropdownMenu.Sub> : item.checked !== undefined ? (
                <DropdownMenu.CheckboxItem
                  className="menu-item"
                  checked={item.checked}
                  disabled={item.disabled}
                  onCheckedChange={item.action}
                >
                  {items.some((i) => i.icon) && (
                    <span className="menu-icon">{item.icon}</span>
                  )}
                  {item.label}
                  {showShortcuts && <ItemShortcut id={item.id} label={item.label} />}
                  <span className="menu-check-trailing">
                    <DropdownMenu.ItemIndicator><Check size={12} /></DropdownMenu.ItemIndicator>
                  </span>
                </DropdownMenu.CheckboxItem>
              ) : <DropdownMenu.Item
                key={item.label}
                className="menu-item"
                disabled={item.disabled}
                onSelect={item.action}
              >
                {items.some((i) => i.icon) && (
                  <span className="menu-icon">{item.icon}</span>
                )}
                {item.label}
                {showShortcuts && <ItemShortcut id={item.id} label={item.label} />}
              </DropdownMenu.Item>}
            </Fragment>
          ))}
  </>;
}
