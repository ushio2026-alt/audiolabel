import { t } from "../../lib/i18n";
import { Languages, Check } from "lucide-react";
import { Dropdown } from "../../components/ui/Dropdown";
import { getLocale, setLocale } from "../../lib/i18n";
import type { ReactNode } from "react";
import {
  Minus,
  Square,
  X,
  PanelLeft,
  PanelRight,
  ArrowLeft,
  ArrowRight,
  Search,
  CircleArrowUp,
  Sun,
  Moon,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IconButton } from "../../components/ui/controls";
import { Menubar } from "../../components/ui/Menubar";
import { NativeMenus, type AppMenu } from "../platform/NativeMenus";
import { native, errorText } from "../../lib/desktop";
export function TitleBar({
  platform,
  menus,
  theme,
  left,
  right,
  canBack,
  canForward,
  onLeft,
  onRight,
  onBack,
  onForward,
  update,
  onSearch,
  onTheme,
  onError,
}: {
  platform: string;
  menus: AppMenu;
  theme: string;
  left: boolean;
  right: boolean;
  canBack: boolean;
  canForward: boolean;
  onLeft: () => void;
  onRight: () => void;
  onBack: () => void;
  onForward: () => void;
  update?: { version: string; open: () => void };
  onSearch: () => void;
  onTheme: () => void;
  onError: (m: string) => void;
}) {
  const mac = platform === "macos";
  const action = (
    name: "minimize" | "toggleMaximize" | "close",
  ) => {
    if (native)
      void getCurrentWindow()
        [name]()
        .catch((e) => onError(errorText(e)));
  };
  const navigation: ReactNode = (
    <div className="titlebar-navigation">
      <IconButton
        shortcutId="left"
        label={left ? t("收起侧栏") : t("展开侧栏")}
        onClick={onLeft}
      >
        <PanelLeft />
      </IconButton>
      <IconButton label={t("后退")} disabled={!canBack} onClick={onBack}>
        <ArrowLeft />
      </IconButton>
      <IconButton label={t("前进")} disabled={!canForward} onClick={onForward}>
        <ArrowRight />
      </IconButton>
    </div>
  );
  return (
    <header
      className="titlebar"
      data-platform={platform}
      aria-label={t("应用标题栏")}
    >
      <NativeMenus menus={menus} platform={platform} onError={onError} />
      {mac ? (
        <>
          <div className="traffic-light-space" aria-hidden="true" />
          {navigation}
        </>
      ) : (
        <>
          {navigation}
          <Menubar menus={menus} />
        </>
      )}
      <div className="titlebar-drag" data-tauri-drag-region />
      {update && <IconButton className="update-action" label={t("查看更新 {0}", [`v${update.version}`])} onClick={update.open}>
        <CircleArrowUp />
      </IconButton>}
      <IconButton
        shortcutId="search"
        label={t("搜索文件与命令…")}
        onClick={onSearch}
      >
        <Search />
      </IconButton>
      <IconButton
        shortcutId="theme"
        label={theme === "dark" ? t("切换浅色主题") : t("切换深色主题")}
        onClick={onTheme}
      >
        {theme === "dark" ? <Sun /> : <Moon />}
      </IconButton>
      <Dropdown
        label={t("切换语言")}
        icon={<Languages />}
        items={[
          {
            label: t("简体中文"),
            icon: getLocale() === "zh-CN" ? <Check size={14} /> : undefined,
            action: () => setLocale("zh-CN"),
          },
          {
            label: "English",
            icon: getLocale() === "en" ? <Check size={14} /> : undefined,
            action: () => setLocale("en"),
          },
        ]}
      />
      <IconButton
        shortcutId="right"
        label={right ? t("收起右侧栏") : t("展开右侧栏")}
        aria-expanded={right}
        aria-controls="extensions"
        onClick={onRight}
      >
        <PanelRight />
      </IconButton>
      {native && !mac && (
        <div className="window-actions">
          <IconButton
            label={t("最小化窗口")}
            onClick={() => action("minimize")}
          >
            <Minus />
          </IconButton>
          <IconButton
            label={t("最大化或还原窗口")}
            onClick={() => action("toggleMaximize")}
          >
            <Square />
          </IconButton>
          <IconButton shortcutId="closeWindow" label={t("关闭窗口")} onClick={() => action("close")}>
            <X />
          </IconButton>
        </div>
      )}
    </header>
  );
}
