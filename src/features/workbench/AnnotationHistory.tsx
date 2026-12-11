import { displayPath, fileStem, numberedFileName } from "../../lib/path-display";
import "./annotation-history.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Copy, History, LocateFixed, Search, X } from "lucide-react";
import { Checkbox, IconButton, Input, Panel } from "../../components/ui/controls";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../../components/ui/collapsible";
import { InteractiveHoverCard } from "../../components/ui/interactive-hover-card";
import { errorText } from "../../lib/errors";
import { Button } from "../../components/ui/button";
import type { ActivityChanges, AnnotationActivity, FileItem } from "../../lib/contracts";
import { t, useLocale } from "../../lib/i18n";

function ChangeRows({ title, changes }: { title: string; changes: ActivityChanges["added"] }) {
  return <section className="history-change-side">
    <h4>{title} · {t("{0} 条记录", [changes.count])}</h4>
    {changes.rows.map((row, index) => <div className="history-change-row" key={index}>
      <p className="history-time-range">{row.start || "—"} → {row.end || "—"} s</p>
      <dl>{row.fields.map((field, index) => <div key={index}><dt>{field.label}</dt><dd>{field.value || t("（空）")}</dd></div>)}</dl>
      {row.truncated && <p className="history-preview-note">{t("字段摘要已截断")}</p>}
    </div>)}
    {changes.count > changes.rows.length && <p>{t("另有 {0} 条未展开", [changes.count - changes.rows.length])}</p>}
  </section>;
}
function HistoryRecord({ item, ordinal, locked, onNavigate, time }: {
  item: AnnotationActivity; ordinal?: number; locked: boolean; onNavigate: (item: AnnotationActivity) => Promise<boolean>; time: Intl.DateTimeFormat;
}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [tone, setTone] = useState<"success" | "error">("success");
  const inFlight = useRef(false);
  async function navigate() {
    if (locked || inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice("");
    try {
      if (await onNavigate(item)) setOpen(false);
      else { setTone("error"); setNotice(t("跳转失败，请检查文件是否存在并完成当前编辑。")); }
    } catch (error) { setTone("error"); setNotice(errorText(error)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const name = numberedFileName(item.fileName, ordinal);
  const feedback = notice && <p role={tone === "error" ? "alert" : "status"} className="feedback-text" data-tone={tone}>{notice}</p>;
  const stamp = new Date(item.time), validTime = Number.isFinite(stamp.getTime());
  return <article className="history-record">
    <div className="history-record-heading">
      <InteractiveHoverCard open={open} onOpenChange={setOpen} content={<div className="history-file-card">
        <strong>{name}</strong><p>{displayPath(item.path)}</p>
        <p>{t(item.action)} · {validTime ? stamp.toLocaleString(time.resolvedOptions().locale) : t("时间未知")}</p>
        {!item.changes && <p>{t("此记录未保存变更详情")}</p>}
        <div className="history-card-actions">
          <Button size="small" variant="outline" onClick={async () => {
            setNotice("");
            try { await navigator.clipboard.writeText(fileStem(item.fileName)); setTone("success"); setNotice(t("文件名已复制")); }
            catch { setTone("error"); setNotice(t("复制失败，请选择完整文件名手动复制。")); }
          }}><Copy size={14} />{t("复制文件名")}</Button>
          <Button size="small" variant="outline" disabled={busy || locked} onClick={() => void navigate()}><LocateFixed size={14} />{t("跳转到文件")}</Button>
        </div>{feedback}
      </div>}><button type="button" className="history-file-name">{name}</button></InteractiveHoverCard>
      <IconButton label={t("跳转到文件：{0}", [name])} disabled={locked || busy} onClick={() => void navigate()}><LocateFixed size={14} /></IconButton>
    </div>
    <p className="history-record-meta"><span className="history-action">{t(item.action)}</span><span>{item.changes ? t("标注总数 {0} → {1}", [item.changes.before, item.changes.after]) : t("操作后共 {0} 条标注", [item.rows])}</span><time dateTime={validTime ? item.time : undefined}>{validTime ? time.format(stamp) : t("时间未知")}</time></p>
    {item.changes ? <Collapsible className="history-changes">
      <CollapsibleTrigger asChild><Button size="small" variant="ghost"><ChevronDown size={12} />{t("查看变更")}</Button></CollapsibleTrigger>
      <CollapsibleContent>
        {item.changes.removed.count === 0 && item.changes.added.count === 0 ? <p>{t("标注内容未变化")}</p> : <>
          <ChangeRows title={t("变更前")} changes={item.changes.removed} />
          <ChangeRows title={t("变更后")} changes={item.changes.added} />
        </>}
        <p className="history-preview-note">{t("仅展示变化的记录，每侧最多 3 条；摘要不用于恢复文件。")}</p>
      </CollapsibleContent>
    </Collapsible> : null}
    {!open && feedback}
  </article>;
}
export function AnnotationHistory({ activity, files, undo, locked, onNavigate, currentFile }: {
  activity: AnnotationActivity[]; locked: boolean; onNavigate: (item: AnnotationActivity) => Promise<boolean>;
  files?: FileItem[]; currentFile?: { path: string; name: string; ordinal?: number }; undo: { label: string; applied: boolean }[];
}) {
  const locale = useLocale();
  const [page, setPage] = useState(0), [query, setQuery] = useState(""), [onlyCurrent, setOnlyCurrent] = useState(false);
  const list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const date = useMemo(() => new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }), [locale]);
  const time = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }), [locale]);
  const ordinals = useMemo(() => new Map(files?.map(file => [file.id, file.ordinal])), [files]);
  const filtered = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
    return activity.filter(item => (!onlyCurrent || item.path === currentFile?.path) && terms.every(term =>
      `${numberedFileName(item.fileName, item.ordinal ?? ordinals.get(item.fileId))} ${item.path} ${item.action} ${t(item.action)}`.toLocaleLowerCase(locale).includes(term)));
  }, [activity, onlyCurrent, currentFile?.path, query, locale, ordinals]);
  const pages = Math.max(1, Math.ceil(filtered.length / 50)), current = Math.min(page, pages - 1);
  const scopePath = onlyCurrent ? currentFile?.path : undefined;
  useEffect(() => { setPage(0); }, [query, onlyCurrent, scopePath]);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [current, query, onlyCurrent, scopePath]);
  useEffect(() => { if (page !== current) setPage(current); }, [page, current]);
  const groups: { day: string; items: AnnotationActivity[] }[] = [];
  for (const item of filtered.slice(current * 50, (current + 1) * 50)) {
    const stamp = new Date(item.time), day = Number.isFinite(stamp.getTime()) ? date.format(stamp) : t("时间未知");
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(item);
  }
  function clear() { setQuery(""); setOnlyCurrent(false); setPage(0); search.current?.focus(); }
  return <Panel title={t("操作历史")} className="history-panel" actions={<span className="history-total">{activity.length}</span>}>
    <div className="history-filters">
      <div className="search-field history-search"><Search size={14} aria-hidden="true" /><Input ref={search} value={query} aria-label={t("搜索操作历史")} placeholder={t("搜索文件、路径或操作…")} onChange={event => setQuery(event.target.value)} />
        {query && <IconButton label={t("清除历史搜索")} onClick={() => { setQuery(""); search.current?.focus(); }}><X size={14} /></IconButton>}
      </div>
      <div className="history-filter-summary"><Checkbox label={t("仅当前文件")} checked={onlyCurrent} disabled={!currentFile && !onlyCurrent} onChange={setOnlyCurrent} /><span role="status">{t("{0} 条记录", [filtered.length])}</span></div>
    </div>
    <div className="history-list" ref={list}>
      {undo.length > 0 && <Collapsible className="history-undo" key={currentFile?.path}>
        <CollapsibleTrigger asChild><Button variant="ghost" className="history-undo-trigger"><ChevronDown size={14} />{t("当前文件撤销／重做")} · {undo.length}</Button></CollapsibleTrigger>
        <CollapsibleContent><p className="history-undo-file">{currentFile && numberedFileName(currentFile.name, currentFile.ordinal)}</p>{undo.map((item, i) => <div key={i} className="history-item"><span>{t(item.label)}</span><small>{t(item.applied ? "可撤销" : "可重做")}</small></div>)}</CollapsibleContent>
      </Collapsible>}
      {groups.length ? groups.map((group, index) => <section className="history-day" key={`${group.day}/${index}`} aria-label={group.day}>
        <h3>{group.day}</h3>{group.items.map(item => <HistoryRecord key={item.id} item={item} ordinal={item.ordinal ?? ordinals.get(item.fileId)} locked={locked} onNavigate={onNavigate} time={time} />)}
      </section>) : <div className="empty-state"><History size={28} /><p>{t(activity.length ? "没有匹配的操作记录" : "暂无标注操作")}</p>
        {query || onlyCurrent ? <Button size="small" variant="outline" onClick={clear}>{t("清除历史筛选")}</Button> : <small>{t("成功保存后显示在这里")}</small>}
      </div>}
    </div>
    {pages > 1 && <nav className="history-pagination" aria-label={t("操作历史分页")}>
      <IconButton label={t("上一页")} disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></IconButton><span>{current + 1} / {pages}</span>
      {current > 0 && <Button size="small" variant="ghost" onClick={() => setPage(0)}>{t("最新记录")}</Button>}
      <IconButton label={t("下一页")} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></IconButton>
    </nav>}
    <div className="panel-footnote">{t("最近 1000 次落盘操作；撤销仅限当前文件会话。")}</div>
  </Panel>;
}
