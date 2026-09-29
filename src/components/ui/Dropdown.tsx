import { Fragment } from "react";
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
export function Dropdown({
  label,
  icon,
  items,
  side = "bottom",
  disabled = false,
}: {
  label: string;
  icon: ReactNode;
  items: {
    id?: ActionId;
    separatorBefore?: boolean;
    label: string;
    action: () => void;
    disabled?: boolean;
    icon?: ReactNode;
  }[];
  side?: "bottom" | "right";
  disabled?: boolean;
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
        >
          {items.map((item) => (
            <Fragment key={item.label}>
              {item.separatorBefore && (
                <DropdownMenu.Separator asChild>
                  <Separator />
                </DropdownMenu.Separator>
              )}
              <DropdownMenu.Item
                key={item.label}
                className="menu-item"
                disabled={item.disabled}
                onSelect={item.action}
              >
                {items.some((i) => i.icon) && (
                  <span className="menu-icon">{item.icon}</span>
                )}
                {item.label}
                <ItemShortcut id={item.id} label={item.label} />
              </DropdownMenu.Item>
            </Fragment>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
