import { compareFiles } from "../../lib/file-order";
import { OpenWithMenu, type FileApplication } from "./OpenWithMenu";
import { errorText } from "../../lib/errors";
import { displayPath } from "../../lib/path-display";
import { notify } from "../notifications/notifications";
import { workspaceKey } from "../session/workspace-session";
import { useFileMarks } from "./use-file-marks";
import { adjacentAvailable, fileNavigation, type FileNeighbor } from "./file-navigation";
import { markRows } from "./file-marks";
import { FileMarkEditor } from "./FileMarkEditor";
import { MarkIcon, MarkImages } from "./MarkIconPicker";
import { Popover, PopoverAnchor, PopoverContent } from "../../components/ui/popover";
import { Dropdown } from "../../components/ui/Dropdown";
import { DateRangeCalendar, matchesDate, rangeLabel } from "../../components/ui/date-range";
import { calendarValue } from "../../components/ui/calendar-date";
import { useInterfaceFont } from "../../components/ui/use-theme-color";
import { t, useLocale } from "../../lib/i18n";
import { memo, useMemo, useState, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { ChevronRight, FileAudio2, Search, ListFilter, ArrowUpDown, FolderOpen, ListMinus, Trash2, Eraser, Copy, Tag, Check } from "lucide-react";
import { Input } from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { ContextSubmenu, ContextMenuCheckboxItem, ContextMenuItemIndicator, ContextMenu, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "../../components/ui/context-menu";
import { VirtualList } from "../../components/ui/VirtualList";
import { DeleteAnnotationDialog } from "./DeleteAnnotationDialog";
import type { AnnotationDeletePlan, FileItem } from "../../lib/contracts";
import type { WorkspaceTab } from "../session/workspace-session";
import { statusLabels, statusIconSize, type FileStatus } from "./file-status";
import { FileStatusIcon, type FileStatusIcons } from "./FileStatusIcon";
import { FileListLayout } from "./file-list-layout";
export const FilePanel = memo(function FilePanel({
  tab,
  matchedFiles,
  onClearMatch,
  activeId,
  statuses,
  counts,
  statusIcons,
  iconSize,
  contextRows,
  durations,
  disabled,
  onOpen,
  onFileOrder,
  latestAnnotated,
  firstAvailableAudio = async ids => ids[0] ?? null,
  onChange,
  listApplications,
  onExternal,
  onReveal,
  onRemove,
  readAnnotationDeletion,
  onDeleteAnnotation,
}: {
  tab: WorkspaceTab;
  matchedFiles?: Set<string>;
  onClearMatch?: () => void;
  activeId?: string;
  statuses: Record<string, FileStatus>;
  counts: Record<string, number>;
  statusIcons?: FileStatusIcons;
  iconSize?: number;
  contextRows?: number;
  durations: Record<string, number>;
  disabled: boolean;
  onOpen: (file: FileItem) => Promise<boolean> | void;
  onFileOrder?: (tabId: string, neighbor: FileNeighbor) => void;
  firstAvailableAudio?: (ids: string[]) => Promise<string | null>;
  latestAnnotated?: (ids: string[]) => Promise<string | null>;
  listApplications?: (id: string) => Promise<FileApplication[]>;
  onExternal?: (file: FileItem, choose: boolean, application?: string) => Promise<void>;
  onReveal?: (file: FileItem) => void;
  onRemove?: (file: FileItem, neighborId?: string | null) => Promise<unknown> | void;
  readAnnotationDeletion?: (fileId: string) => Promise<AnnotationDeletePlan>;
  onDeleteAnnotation?: (fileId: string, plan: AnnotationDeletePlan) => Promise<void>;
  onChange: (
    v: Partial<Pick<WorkspaceTab, "query" | "filter" | "ascending" | "annotationDates" | "markFilter" | "groupByMark" | "collapsedMarkGroups">>,
  ) => void;
}) {
  const {marks, ready, error: markError, save, refresh} = useFileMarks(workspaceKey(tab), tab.revision);
  const [editor, setEditor] = useState<{fileId?: string}>();
  const byId = useMemo(() => new Map(marks.definitions.map(m => [m.id, m])), [marks.definitions]);
  useEffect(() => {
    if (!ready) return;
    const exists = (id: string) => id === "unmarked" || byId.has(id);
    const patch: Partial<Pick<WorkspaceTab, "markFilter" | "collapsedMarkGroups">> = {};
    if (tab.markFilter && !exists(tab.markFilter)) patch.markFilter = undefined;
    if (tab.collapsedMarkGroups?.some(id => !exists(id))) patch.collapsedMarkGroups = tab.collapsedMarkGroups.filter(exists);
    if (Object.keys(patch).length) onChange(patch);
  }, [byId, ready, tab.markFilter, tab.collapsedMarkGroups, onChange]);
  const report = (e: unknown) => notify("error", errorText(e));
  const [dateOpen, setDateOpen] = useState(false);
  const dateRequested = useRef(false);
  const restoreDateFocus = useRef(true);
  const filterAnchor = useRef<HTMLDivElement>(null);
  useEffect(() => { setDateOpen(false); dateRequested.current = false; }, [tab.id]);
  const [deletion, setDeletion] = useState<{ tabId: string; file: FileItem }>();
  useEffect(() => setDeletion(undefined), [tab.id]);
  const locale = useLocale();
  const pixels = statusIconSize(iconSize);
  const indexDigits = Math.max(3, String(tab.files.at(-1)?.ordinal ?? tab.files.length).length);
  const interfaceFont = useInterfaceFont(".file-row");
  const { totals, countDigits } = useMemo(() => {
    const totals: Record<string, number> = {};
    let largestCount = 0;
    for (const file of tab.files) {
      const status = statuses[file.id];
      totals[status] = (totals[status] ?? 0) + 1;
      if (status === "annotated") largestCount = Math.max(largestCount, counts[file.id]);
    }
    return { totals, countDigits: largestCount > 0 ? String(largestCount).length : 0 };
  }, [tab.files, statuses, counts]);
  const statusColumnWidth = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = interfaceFont;
    const measure = (text: string) => ctx?.measureText(text).width ?? text.length * 12;
    const countWidth = countDigits ? 6 + measure("0".repeat(countDigits)) : 0;
    const textWidth = Math.max(...Object.entries(statusLabels).map(([status, label]) =>
      measure(t(label)) + (status === "annotated" ? countWidth : 0)));
    return Math.max(104, Math.ceil(textWidth + pixels + 6 + 16));
  }, [interfaceFont, pixels, locale, countDigits]);
  const extraIconWidth = statusColumnWidth - 104;
  const layoutCache = useMemo(() => new FileListLayout(), []);
  const layout = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = interfaceFont;
    return layoutCache.measure(tab.files, interfaceFont, name => ctx?.measureText(name).width ?? name.length * 12);
  }, [layoutCache, tab.files, interfaceFont]);
  const contentWidth = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) ctx.font = interfaceFont;
    return Math.max(
      280,
      Math.ceil(layout.nameWidth) +
        218 +
        (ctx?.measureText("0".repeat(indexDigits)).width ?? indexDigits * 12) +
        12,
    );
  }, [layout.nameWidth, interfaceFont, indexDigits]);
  const ordered = useMemo(
    () => (tab.ascending ? layout.ascending : layout.descending).map(index => tab.files[index]),
    [layout, tab.files, tab.ascending],
  );
  const ordinals = useMemo(() => new Map(layout.ascending.map((index, position) => [tab.files[index].id, position + 1])), [layout, tab.files]);
  const visible = useMemo(() => {
    const query = tab.query.toLocaleLowerCase();
    return ordered.filter(
      (f) =>
        (!tab.markFilter || (tab.markFilter === "unmarked" ? !marks.assignments[f.id]?.length : marks.assignments[f.id]?.includes(tab.markFilter))) &&
        (!matchedFiles || matchedFiles.has(f.id)) &&
        matchesDate(f.summary?.annotationModifiedMs, tab.annotationDates) &&
        f.name.toLocaleLowerCase().includes(query) &&
        (tab.filter === "all" || statuses[f.id] === tab.filter),
    );
  }, [ordered, tab.query, tab.filter, statuses, matchedFiles, tab.annotationDates, marks.assignments, tab.markFilter]);
  const collapsed = useMemo(() => new Set(tab.collapsedMarkGroups), [tab.collapsedMarkGroups]);
  const entries = useMemo(() => markRows(visible, marks, !!tab.groupByMark, tab.markFilter, collapsed), [visible, marks, tab.groupByMark, tab.markFilter, collapsed]);
  const neighbor = useMemo(() => fileNavigation(ordered, entries.flatMap(row => "file" in row ? [row.file] : [])), [ordered, entries]);
  useLayoutEffect(() => { onFileOrder?.(tab.id, neighbor); }, [onFileOrder, tab.id, neighbor]);
  const recentRequest = useRef(0);
  const recentList = useRef({ visible, entries });
  useLayoutEffect(() => { recentList.current = { visible, entries }; }, [visible, entries]);
  useLayoutEffect(() => () => { recentRequest.current++; }, [
    tab.id, tab.query, tab.filter, tab.annotationDates, tab.markFilter, tab.groupByMark,
    tab.collapsedMarkGroups, matchedFiles, marks.assignments, tab.lastAnnotatedId, tab.deletedRecent, tab.ascending, disabled,
  ]);
  function toggleGroup(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange({ collapsedMarkGroups: [...next] });
  }
  function revealFile(fileId: string, reveal: (index: number) => void) {
    const index = recentList.current.entries.findIndex(row => "file" in row && row.file.id === fileId);
    if (tab.groupByMark && index < 0) {
      const group = tab.markFilter ?? marks.assignments[fileId]?.[0] ?? "unmarked";
      if (collapsed.has(group)) toggleGroup(group);
    } else reveal(index);
  }
  function jumpToCurrent(reveal: (index: number) => void) {
    if (!activeId) return;
    if (!visible.some(file => file.id === activeId)) {
      notify("info", t("当前文件不在筛选结果中。调整筛选条件后即可定位。"));
      return;
    }
    revealFile(activeId, reveal);
  }
  async function jumpToRecent(reveal: (index: number) => void) {
    const request = ++recentRequest.current;
    const current = () => request === recentRequest.current;
    let deleted = tab.deletedRecent;
    let file = visible.find(item => item.id === tab.lastAnnotatedId);
    let direction: -1 | 1 | undefined;
    try {
      const remembered = tab.files.find(item => item.id === tab.lastAnnotatedId);
      if (!deleted && remembered && !(await firstAvailableAudio([remembered.id]))) {
        deleted = { file: remembered, reason: "missing" };
      }
      if (!current()) return;
      if (!deleted) {
        if (!file && latestAnnotated && visible.length) {
          const id = await latestAnnotated(visible.map(item => item.id));
          if (!current()) return;
          file = recentList.current.visible.find(item => item.id === id);
        }
        if (file && file.id !== remembered?.id && !(await firstAvailableAudio([file.id]))) deleted = { file, reason: "missing" };
        if (!current()) return;
      }
      let reason = "";
      if (deleted) {
        const anchor = deleted.file;
        const source = anchor.ordinal ? `#${anchor.ordinal}` : anchor.name;
        reason = t(deleted.reason === "annotation" ? "{0} 的标注文件已删除" :
          deleted.reason === "removed" ? "{0} 已从文件列表移除" : "{0} 文件已移走或删除", [source]);
        const sequence = recentList.current.visible.filter(item => item.id !== anchor.id);
        const index = sequence.findIndex(item => compareFiles(item, anchor) * (tab.ascending ? 1 : -1) > 0);
        sequence.splice(index < 0 ? sequence.length : index, 0, anchor);
        let candidates = sequence;
        if (tab.groupByMark) {
          const grouped = markRows(sequence, marks, true, tab.markFilter).flatMap(row => "file" in row ? [row.file] : []);
          const unique = Array.from(new Map(grouped.map(item => [item.id, item])).values());
          if (unique.some(item => item.id === anchor.id)) candidates = unique;
        }
        const next = await adjacentAvailable(candidates, anchor, firstAvailableAudio, current);
        if (!current()) return;
        if (!next) { notify("info", t("{0}。当前筛选范围内没有其他可定位的文件。", [reason])); return; }
        file = next.file;
        direction = next.direction;
      }
      if (!file) { notify("info", t("当前列表中没有最近标注记录")); return; }
      const fileId = file.id;
      if (!recentList.current.visible.some(item => item.id === fileId)) return;
      revealFile(fileId, reveal);
      const opened = await onOpen(file);
      if (direction && opened !== false) {
        const target = file.ordinal ? `#${file.ordinal}` : file.name;
        notify("info", t(direction === 1 ? "{0}，已定位到下一项 {1}。" : "{0}，已定位到上一项 {1}。", [reason, target]));
      }
    } catch (error) { if (current()) report(error); }
  }
  return (
    <MarkImages.Provider value={marks.images}><section
      className="files-panel"
      aria-label={t("文件列表")}
      style={
      { "--file-index-width": `calc(${indexDigits}ch + 12px)`, "--file-status-column-width": `${statusColumnWidth}px` } as CSSProperties
      }
    >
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
        <Popover open={dateOpen} onOpenChange={setDateOpen}><PopoverAnchor asChild><div ref={filterAnchor}><Dropdown onCloseAutoFocus={event => { if (dateRequested.current) { event.preventDefault(); dateRequested.current = false; } }} label={t("文件状态筛选")} icon={<ListFilter size={16} />} showShortcuts={false} items={[
          { label: t("全部文件"), checked: tab.filter === "all", action: () => onChange({ filter: "all" }) },
          ...Object.entries(statusLabels).map(([value, label]) => ({ label: t(label), checked: tab.filter === value, action: () => onChange({ filter: value }) })),
          { label: t("按标记筛选"), separatorBefore: true, disabled: !ready, action: () => {}, children: [
            { label: t("不限标记"), checked: !tab.markFilter, action: () => onChange({markFilter: undefined}) },
            { label: t("未标记"), checked: tab.markFilter === "unmarked", action: () => onChange({markFilter: "unmarked"}) },
            ...marks.definitions.map(m => ({key: m.id, label: m.name, icon: <MarkIcon icon={m.icon} />, checked: tab.markFilter === m.id, action: () => onChange({markFilter: m.id})})),
          ] },
          { label: t("按标记分组"), disabled: !ready, checked: !!tab.groupByMark, action: () => onChange({groupByMark: !tab.groupByMark}) },
          { label: t("管理文件标记"), disabled: !ready, action: () => setEditor({}) },
          { label: t("标注日期筛选"), action: () => {}, separatorBefore: true, children: [
            { label: t("不限日期"), checked: !tab.annotationDates, action: () => onChange({ annotationDates: undefined }) },
            { label: t("今天"), action: () => { const today = calendarValue(new Date()); onChange({ annotationDates: { from: today, to: today } }); } },
            { label: t("选择日期范围…"), action: () => { dateRequested.current = true; restoreDateFocus.current = true; setDateOpen(true); } },
          ] },
        ]} /></div></PopoverAnchor><PopoverContent className="date-range-popover" align="end" aria-label={t("标注日期筛选")} onInteractOutside={() => { restoreDateFocus.current = false; }} onCloseAutoFocus={event => { event.preventDefault(); if (restoreDateFocus.current) filterAnchor.current?.querySelector("button")?.focus(); }}>
          <DateRangeCalendar value={tab.annotationDates} onChange={annotationDates => { onChange({ annotationDates }); setDateOpen(false); }} />
        </PopoverContent></Popover>
      </div>
      {editor && <FileMarkEditor definitions={marks.definitions} fileId={editor.fileId} save={save} close={() => setEditor(undefined)} />}
      {markError && <div className="statistics-filter" role="alert">{t(markError)}<Button size="small" variant="ghost" onClick={() => void refresh()}>{t("重试")}</Button></div>}
      {tab.markFilter && <div className="statistics-filter"><span>{tab.markFilter === "unmarked" ? t("未标记") : byId.get(tab.markFilter)?.name}</span><Button size="small" variant="ghost" onClick={() => onChange({markFilter: undefined})}>{t("清除")}</Button></div>}
      {tab.annotationDates && <div className="statistics-filter"><span>{rangeLabel(tab.annotationDates)}</span><Button size="small" variant="ghost" onClick={() => onChange({ annotationDates: undefined })}>{t("清除")}</Button></div>}
      {matchedFiles && (
        <div className="statistics-filter">
          <span>{t("统计匹配：{0} 个文件", [matchedFiles.size])}</span>
          <Button size="small" variant="ghost" onClick={onClearMatch}>
            {t("清除")}
          </Button>
        </div>
      )}
      <VirtualList
        backToTop
        empty={<div className="empty-state">{t("没有匹配的文件")}</div>}
        currentFile={{ disabled: disabled || !activeId, onJump: jumpToCurrent }}
        recent={{
          disabled: disabled || (!visible.length && !tab.lastAnnotatedId && !tab.deletedRecent),
          onJump: jumpToRecent,
        }}
        items={entries}
        minWidth={contentWidth + extraIconWidth + (marks.definitions.length ? 46 : 0)}
        rowHeight={28}
        label={t("音频文件")}
        itemKey={row => row.key}
        activeIndex={entries.findIndex(row => "file" in row && row.file.id === activeId)}
        header={
          <div className="file-columns">
            <span className="file-index">{t("序号")}</span>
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
        render={(row, _rowIndex, revealFollowing) => {
          if (!("file" in row)) return (
            <Button variant="ghost" className="file-mark-group" aria-expanded={!collapsed.has(row.key)} onClick={() => toggleGroup(row.key)}>
              <ChevronRight className="group-chevron" size={14} aria-hidden="true" />
              {row.mark && <MarkIcon icon={row.mark.icon} />}
              <span className="group-name">{row.mark?.name ?? t("未标记")}</span>
              <span>· {row.count}</span>
            </Button>
          );
          const f = row.file;
          const fileMarks = (marks.assignments[f.id] ?? []).flatMap(id => byId.get(id) ?? []);
          return (
          <ContextMenu>
          <ContextMenuTrigger asChild disabled={disabled}>
          <Button
            className="file-row"
            data-file-id={f.id}
            variant="ghost"
            aria-pressed={f.id === activeId}
            disabled={disabled}
            onClick={() => {
              if (contextRows) revealFollowing(contextRows);
              onOpen(f);
            }}
          >
            <span className="file-index">{f.ordinal ?? ordinals.get(f.id)}</span>
            <span className="file-name">
              {fileMarks.length ? <span className="file-mark-icons" title={fileMarks.map(m => m.name).join(" · ")} aria-label={fileMarks.map(m => m.name).join(" · ")}>
                {fileMarks.slice(0, 2).map(m => <MarkIcon key={m.id} icon={m.icon} />)}{fileMarks.length > 2 && "+" + (fileMarks.length - 2)}
              </span> : <FileAudio2 size={14} />}
              <span>{f.name}</span>
            </span>
            <span className="file-duration">
              {durations[f.id] === undefined
                ? "—"
                : `${Math.floor(durations[f.id] / 60)}:${(durations[f.id] % 60).toFixed(2).padStart(5, "0")}`}
            </span>
            <span className={`file-count status-${statuses[f.id]}`}>
              <FileStatusIcon status={statuses[f.id]} icons={statusIcons} size={pixels} />
              <span>{t(statusLabels[statuses[f.id]])}</span>
              {statuses[f.id] === "annotated" && <span className="annotation-count">{counts[f.id]}</span>}
            </span>
          </Button>
          </ContextMenuTrigger>
          <ContextMenuPortal>
            <ContextMenuContent className="menu-content" aria-label={t("文件操作")}
              onCloseAutoFocus={(event) => {
                // A removed virtual row no longer owns a focusable trigger.
                event.preventDefault();
                requestAnimationFrame(() => {
                  if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
                  const rows = document.querySelectorAll<HTMLButtonElement>(".file-row");
                  const target = Array.from(rows).find((row) => row.dataset.fileId === f.id)
                    ?? document.querySelector<HTMLButtonElement>('.file-row[aria-pressed="true"]')
                    ?? document.querySelector<HTMLButtonElement>(".file-row, .file-columns button");
                  target?.focus({ preventScroll: true });
                });
              }}>
              <OpenWithMenu fileId={f.id} list={listApplications} current={() => onOpen(f)}
                external={onExternal && ((choose, application) => void onExternal(f, choose, application).catch(report))} />
              <ContextSubmenu label={t("添加标记")} icon={<Tag size={16} />} disabled={!ready}>
                {marks.definitions.map(m => <ContextMenuCheckboxItem key={m.id} className="menu-item" checked={!!marks.assignments[f.id]?.includes(m.id)}
                  onCheckedChange={selected => void save({kind: "assign", fileId: f.id, id:m.id, selected: selected === true}).catch(report)}>
                  <MarkIcon icon={m.icon} /><span>{m.name}</span><span className="menu-check-trailing"><ContextMenuItemIndicator><Check size={12} /></ContextMenuItemIndicator></span>
                </ContextMenuCheckboxItem>)}
                {!!marks.definitions.length && <ContextMenuSeparator className="separator" />}
                <ContextMenuItem className="menu-item" onSelect={() => setEditor({fileId:f.id})}>{t("新建并添加标记")}</ContextMenuItem>
                <ContextMenuItem className="menu-item" onSelect={() => setEditor({})}>{t("管理文件标记")}</ContextMenuItem>
              </ContextSubmenu>
              {!!fileMarks.length && <ContextMenuItem className="menu-item" disabled={!ready}
                onSelect={() => void save({kind:"clear", fileId:f.id}).catch(report)}>
                <Eraser size={16}/><span>{t("清除标记")}</span>
              </ContextMenuItem>}
              <ContextMenuItem className="menu-item" onSelect={async () => {
                try { await navigator.clipboard.writeText(displayPath(f.path)); notify("success", t("文件路径已复制")); } catch (e) { report(e); }
              }}><Copy size={16} /><span>{t("复制文件路径")}</span></ContextMenuItem>
              <ContextMenuItem className="menu-item" disabled={disabled || !onReveal} onSelect={() => onReveal?.(f)}>
                <FolderOpen size={16} /><span>{t("打开文件所在位置")}</span>
              </ContextMenuItem>
              <ContextMenuItem className="menu-item" disabled={disabled || !onRemove}
                onSelect={() => {
                  const neighborId = (neighbor(f.id, 1) ?? neighbor(f.id, -1))?.id;
                  void Promise.resolve(onRemove?.(f, neighborId ?? null)).then(() => {
                    requestAnimationFrame(() => {
                      if (document.activeElement === document.body) {
                        const target = document.querySelector<HTMLButtonElement>('.file-row[aria-pressed="true"]')
                          ?? document.querySelector<HTMLButtonElement>('.file-row, .file-columns button');
                        target?.focus({ preventScroll: true });
                      }
                    });
                  });
                }}>
                <ListMinus size={16} /><span>{t("在列表中移除")}</span>
              </ContextMenuItem>
              <ContextMenuSeparator className="separator" />
              <ContextMenuItem className="menu-item" data-danger="true" disabled={disabled || !readAnnotationDeletion || !onDeleteAnnotation} onSelect={() => setDeletion({ tabId: tab.id, file: f })}>
                <Trash2 size={16} /><span>{t("删除匹配的标注文件")}</span>
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenuPortal>
          </ContextMenu>
        ); }}
      />

      {deletion?.tabId === tab.id && readAnnotationDeletion && onDeleteAnnotation && <DeleteAnnotationDialog key={`${deletion.tabId}:${deletion.file.id}`} file={deletion.file} read={readAnnotationDeletion} remove={onDeleteAnnotation} onClose={() => {
        const id = deletion.file.id; setDeletion(undefined);
        requestAnimationFrame(() => {
          if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
          const target = Array.from(document.querySelectorAll<HTMLButtonElement>(".file-row")).find(row => row.dataset.fileId === id)
            ?? document.querySelector<HTMLButtonElement>('.file-row[aria-pressed="true"], .file-columns button');
          target?.focus({ preventScroll: true });
        });
      }} />}
      <div className="file-summary">
        <span>
          {visible.length} / {tab.files.length} {t("文件数")}
        </span>
        <div>
          {Object.entries(statusLabels).filter(([status]) => status !== "loading" || (totals.loading ?? 0) > 0).map(([status, label]) => (
            <span key={status} className={`status-${status}`}>
              {t(label)} {totals[status] ?? 0}
            </span>
          ))}
        </div>
      </div>
    </section></MarkImages.Provider>
  );
});
