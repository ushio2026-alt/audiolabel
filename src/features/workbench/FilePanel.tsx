import { useInterfaceFont } from "../../components/ui/use-theme-color";
import { t, useLocale } from "../../lib/i18n";
import { memo, useMemo } from "react";
import { FileAudio2, Search, ListFilter, ArrowUpDown } from "lucide-react";
import { Input, Select } from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { VirtualList } from "../../components/ui/VirtualList";
import type { FileItem } from "../../lib/contracts";
import type { WorkspaceTab } from "../session/workspace-session";
import { statusLabels, statusEmoji, type FileStatus } from "./file-status";
const fileCollator = new Intl.Collator("zh-CN", { numeric: true });
export const FilePanel = memo(function FilePanel({
  tab,
  activeId,
  statuses,
  durations,
  disabled,
  onOpen,
  onChange,
}: {
  tab: WorkspaceTab;
  activeId?: string;
  statuses: Record<string, FileStatus>;
  durations: Record<string, number>;
  disabled: boolean;
  onOpen: (file: FileItem) => void;
  onChange: (
    v: Partial<Pick<WorkspaceTab, "query" | "filter" | "ascending">>,
  ) => void;
}) {
  useLocale();
  const interfaceFont = useInterfaceFont();
  const contentWidth = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = interfaceFont;
    return Math.max(
      280,
      Math.ceil(
        tab.files.reduce(
          (max, f) =>
            Math.max(max, ctx?.measureText(f.name).width ?? f.name.length * 12),
          0,
        ),
      ) + 218,
    );
  }, [tab.files, interfaceFont]);
  const ordered = useMemo(
    () =>
      [...tab.files].sort(
        (a, b) =>
          (tab.ascending ? 1 : -1) * fileCollator.compare(a.name, b.name),
      ),
    [tab.files, tab.ascending],
  );
  const visible = useMemo(() => {
    const query = tab.query.toLocaleLowerCase();
    return ordered.filter(
      (f) =>
        f.name.toLocaleLowerCase().includes(query) &&
        (tab.filter === "all" || statuses[f.id] === tab.filter),
    );
  }, [ordered, tab.query, tab.filter, statuses]);
  const totals = useMemo(() => {
    const result: Record<string, number> = {};
    for (const f of tab.files)
      result[statuses[f.id]] = (result[statuses[f.id]] ?? 0) + 1;
    return result;
  }, [tab.files, statuses]);
  return (
    <section className="files-panel" aria-label={t("文件列表")}>
      <div className="file-tools">
        <div className="search-field">
          <Search size={14} />
          <Input
            aria-label={t("搜索当前工作区文件")}
            placeholder={t("筛选文件…")}
            value={tab.query}
            onChange={(e) => onChange({ query: e.target.value })}
          />
        </div>
        <Select
          label={t("文件状态筛选")}
          trigger={<ListFilter size={16} />}
          value={tab.filter}
          onChange={(filter) => onChange({ filter })}
          options={[
            { value: "all", label: t("全部文件") },
            ...Object.entries(statusLabels).map(([value, label]) => ({
              value,
              label: t(label),
            })),
          ]}
        />
      </div>
      {visible.length ? (
        <VirtualList
          backToTop
          items={visible}
          minWidth={contentWidth}
          rowHeight={28}
          label={t("音频文件")}
          itemKey={(f) => f.id}
          activeIndex={visible.findIndex((f) => f.id === activeId)}
          header={
            <div className="file-columns">
              <Button
                size="small"
                variant="ghost"
                onClick={() => onChange({ ascending: !tab.ascending })}
              >
                {t("名称")}
                <ArrowUpDown size={12} />
              </Button>
              <span className="file-duration">{t("时长")}</span>
              <span className="file-count">{t("状态")}</span>
            </div>
          }
          render={(f) => (
            <Button
              className="file-row"
              variant="ghost"
              aria-pressed={f.id === activeId}
              disabled={disabled}
              onClick={() => onOpen(f)}
            >
              <span className="file-name">
                <FileAudio2 size={14} />
                <span>{f.name}</span>
              </span>
              <span className="file-duration">
                {durations[f.id] === undefined
                  ? "—"
                  : `${Math.floor(durations[f.id] / 60)}:${(durations[f.id] % 60).toFixed(2).padStart(5, "0")}`}
              </span>
              <span className={`file-count status-${statuses[f.id]}`}>
                <span aria-hidden="true">{statusEmoji[statuses[f.id]]}</span>
                {t(statusLabels[statuses[f.id]])}
              </span>
            </Button>
          )}
        />
      ) : (
        <div className="empty-state">{t("没有匹配的文件")}</div>
      )}
      <div className="file-summary">
        <span>
          {visible.length} / {tab.files.length} {t("文件数")}
        </span>
        <div>
          {Object.entries(statusLabels).map(([status, label]) => (
            <span key={status} className={`status-${status}`}>
              {t(label)} {totals[status] ?? 0}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
});
