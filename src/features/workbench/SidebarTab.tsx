import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Tooltip } from "../../components/ui/controls";
import { TabsList, TabsTrigger } from "../../components/ui/tabs";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuPortal,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../../components/ui/context-menu";
import type { CloseTabs } from "./sidebar-tabs";
import { t } from "../../lib/i18n";

function revealTab(tab: HTMLElement | null) {
  const list = tab?.closest<HTMLElement>('[role="tablist"]');
  if (!tab || !list) return;
  const item = tab.getBoundingClientRect();
  const viewport = list.getBoundingClientRect();
  if (item.left < viewport.left) list.scrollLeft += item.left - viewport.left;
  else if (item.right > viewport.right)
    list.scrollLeft += item.right - viewport.right;
}

/** Only tabs scroll; add/menu controls keep their own space outside the viewport. */
export function SidebarTabStrip({
  label,
  children,
  actions,
}: {
  label: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const observer = new ResizeObserver(() =>
      revealTab(node.querySelector(".workspace-tab.active")),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="sidebar-tab-strip">
      <TabsList ref={list} className="sidebar-tab-list" aria-label={label}>
        {children}
      </TabsList>
      <div className="sidebar-tab-actions">{actions}</div>
    </div>
  );
}

export function SidebarTab({
  id,
  label,
  icon,
  active,
  position,
  count,
  disabled = false,
  closeLabel,
  onClose,
  onReload,
  reloadDisabled = false,
}: {
  id: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  position: number;
  count: number;
  disabled?: boolean;
  closeLabel: string;
  onClose: (scope: CloseTabs) => void;
  onReload: () => void;
  reloadDisabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const strip = useRef<HTMLElement | null>(null);
  const actionTaken = useRef(false);
  useEffect(() => {
    if (active) revealTab(ref.current);
  }, [active]);
  const actions: [CloseTabs, string][] = [
    ["current", "关闭当前标签页"],
    ["left", "关闭左侧标签页"],
    ["right", "关闭右侧标签页"],
    ["others", "关闭其他标签页"],
    ["all", "关闭全部标签页"],
  ];
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          previousFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          strip.current = ref.current?.closest('[role="tablist"]') ?? null;
          actionTaken.current = false;
        }
      }}
    >
      <ContextMenuTrigger asChild>
        <div ref={ref} className={`workspace-tab ${active ? "active" : ""}`}>
          <Tooltip content={label}>
            <TabsTrigger asChild value={id}>
              <Button variant="ghost" disabled={disabled}>
                <span className="sidebar-tab-icon">{icon}</span>
                <span className="sidebar-tab-label">{label}</span>
              </Button>
            </TabsTrigger>
          </Tooltip>
          <IconButton
            label={closeLabel}
            disabled={disabled}
            onClick={() => onClose("current")}
          >
            <X size={13} />
          </IconButton>
        </div>
      </ContextMenuTrigger>
      <ContextMenuPortal>
        <ContextMenuContent
          className="menu-content"
          aria-label={t("标签页操作")}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const previous = previousFocus.current;
            const target =
              !actionTaken.current &&
              previous?.isConnected &&
              previous !== document.body
                ? previous
                : (strip.current?.querySelector<HTMLElement>(
                    '[role="tab"][data-state="active"]',
                  ) ?? strip.current?.querySelector<HTMLElement>("button"));
            target?.focus({ preventScroll: true });
          }}
        >
          <ContextMenuItem
            className="menu-item"
            disabled={disabled || reloadDisabled}
            onSelect={() => {
              actionTaken.current = true;
              onReload();
            }}
          >
            {t("重新加载")}
          </ContextMenuItem>
          <ContextMenuSeparator className="separator" />
          {actions.map(([scope, label], index) => (
            <div key={scope}>
              {index === 1 && <ContextMenuSeparator className="separator" />}
              <ContextMenuItem
                className="menu-item"
                disabled={
                  disabled ||
                  (scope === "left" && position === 0) ||
                  (scope === "right" && position === count - 1) ||
                  (scope === "others" && count < 2)
                }
                onSelect={() => {
                  actionTaken.current = true;
                  onClose(scope);
                }}
              >
                {t(label)}
              </ContextMenuItem>
            </div>
          ))}
        </ContextMenuContent>
      </ContextMenuPortal>
    </ContextMenu>
  );
}
