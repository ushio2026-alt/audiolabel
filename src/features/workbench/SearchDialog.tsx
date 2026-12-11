import { numberedFileName } from "../../lib/path-display";
import { t } from "../../lib/i18n";
import { useMemo, useRef, useState } from "react";
import { FileAudio2, Terminal } from "lucide-react";
import { Dialog } from "../../components/ui/controls";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "../../components/ui/command";
import { menuLeaves } from "../../components/ui/Menubar";
import type { AppMenu } from "../platform/NativeMenus";
import type { WorkspaceTab } from "../session/workspace-session";
export function SearchDialog({
  open,
  onClose,
  tabs,
  menus,
  onFile,
}: {
  open: boolean;
  onClose: () => void;
  tabs: WorkspaceTab[];
  menus: AppMenu;
  onFile: (tabId: string, fileId: string) => void;
}) {
  const pending = useRef<(() => void) | null>(null);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const results = useMemo(() => {
    let total = 0;
    const items: {
      tab: WorkspaceTab;
      file: WorkspaceTab["files"][number];
    }[] = [];
    for (const tab of tabs)
      for (const file of tab.files)
        if (
          !needle ||
          `${numberedFileName(file.name, file.ordinal)} ${file.path} ${tab.name}`
            .toLocaleLowerCase()
            .includes(needle)
        ) {
          total++;
          if (items.length < 100) items.push({ tab, file });
        }
    return { total, items };
  }, [tabs, needle]);
  const actions = menus
    .flatMap((m) => menuLeaves(m.items).map((i) => ({ ...i, group: m.label })))
    .filter(
      (i) =>
        !needle || `${i.group} ${i.label}`.toLocaleLowerCase().includes(needle),
    );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      onAfterClose={() => {
        // Hand off only after the search focus scope has been released.
        const action = pending.current;
        pending.current = null;
        action?.();
      }}
      title={t("搜索与命令")}
      description={t("搜索已打开工作区中的文件，或执行应用命令。")}
    >
      <Command shouldFilter={false} loop>
        <CommandInput
          placeholder={t("搜索文件、路径或命令…")}
          aria-label={t("搜索文件或命令")}
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          <CommandEmpty>{t("没有匹配的文件或命令")}</CommandEmpty>
          {results.items.length > 0 && (
            <CommandGroup
              heading={t("文件 · {0}{1}", [
                results.total,
                results.total > 100 ? t("（显示前 100 项）") : "",
              ])}
            >
              {results.items.map(({ tab, file }) => (
                <CommandItem
                  key={`${tab.id}/${file.id}`}
                  value={`${tab.id}/${file.id}`}
                  onSelect={() => {
                    pending.current = () => onFile(tab.id, file.id);
                    onClose();
                  }}
                >
                  <FileAudio2 size={16} />
                  <span className="search-result-name">
                    {numberedFileName(file.name, file.ordinal)}
                    <small>{file.path}</small>
                  </span>
                  <span className="search-result-origin">{tab.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {actions.length > 0 && (
            <CommandGroup heading={t("应用命令")}>
              {actions.map((i) => (
                <CommandItem
                  key={`${i.group}/${i.label}`}
                  value={`command:${i.id ?? `${i.group}/${i.label}`}`}
                  disabled={i.disabled}
                  onSelect={() => {
                    pending.current = i.action;
                    onClose();
                  }}
                >
                  <Terminal size={15} />
                  <span>{i.label}</span>
                  <small>{i.group}</small>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
        <div className="command-footer">
          <span>{t("↑ ↓ 选择")}</span>
          <span>{t("↵ 打开")}</span>
          <span>{t("esc 关闭")}</span>
        </div>
      </Command>
    </Dialog>
  );
}
