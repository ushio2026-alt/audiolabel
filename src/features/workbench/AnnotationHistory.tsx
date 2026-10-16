import { useState } from "react";
import { Copy, History, LocateFixed } from "lucide-react";
import { Panel } from "../../components/ui/controls";
import { InteractiveHoverCard } from "../../components/ui/interactive-hover-card";
import { errorText } from "../../lib/desktop";
import { Button } from "../../components/ui/button";
import type { AnnotationActivity } from "../../lib/contracts";
import { t } from "../../lib/i18n";
function HistoryFileCard({ item, locked, onNavigate }: { item: AnnotationActivity; locked: boolean; onNavigate: (item: AnnotationActivity) => Promise<boolean> }) {
  const [noticeTone, setNoticeTone] = useState<"success" | "error">("success");
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  return <InteractiveHoverCard open={open} onOpenChange={setOpen} content={<div className="history-file-card">
    <strong>{item.fileName}</strong><p>{item.path}</p>
    <div className="history-card-actions">
      <Button size="small" variant="outline" disabled={busy} onClick={async () => {
        setNotice(""); setBusy(true);
        try { await navigator.clipboard.writeText(item.fileName); setNoticeTone("success"); setNotice(t("文件名已复制")); }
        catch { setNoticeTone("error"); setNotice(t("复制失败，请选择完整文件名手动复制。")); }
        finally { setBusy(false); }
      }}><Copy size={14} />{t("复制文件名")}</Button>
      <Button size="small" variant="outline" disabled={busy || locked} onClick={async () => {
        setNotice(""); setBusy(true);
        try { if (await onNavigate(item)) setOpen(false); else { setNoticeTone("error"); setNotice(t("跳转失败，请检查文件是否存在并完成当前编辑。")); } }
        catch (error) { setNoticeTone("error"); setNotice(errorText(error)); }
        finally { setBusy(false); }
      }}><LocateFixed size={14} />{t("跳转到文件")}</Button>
    </div>
    {notice && <p role="status" className="feedback-text" data-tone={noticeTone}>{notice}</p>}
  </div>}>
    <button type="button" className="history-file-name">{item.fileName}</button>
  </InteractiveHoverCard>;
}
export function AnnotationHistory({ activity, undo, locked, onNavigate }: { activity: AnnotationActivity[]; locked: boolean; onNavigate: (item: AnnotationActivity) => Promise<boolean>; undo: { label: string; applied: boolean }[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(activity.length / 50)), current = Math.min(page, pages - 1);
  return <Panel title={t("操作历史")} className="history-panel">
    <div className="history-list">
      {undo.length > 0 && <details className="history-undo"><summary>{t("当前文件可撤销操作")} · {undo.length}</summary>{undo.map((item, i) => <div key={i} className={`history-item ${item.applied ? "" : "undone"}`}><span>{t(item.label)}</span><small>{t(item.applied ? "已保存" : "已撤销")}</small></div>)}</details>}
      {activity.length ? activity.slice(current * 50, (current + 1) * 50).map(item => <article className="history-item history-record" key={item.id}>
        <History size={14} /><div><HistoryFileCard item={item} locked={locked} onNavigate={onNavigate} /><span>{t(item.action)} · {t("{0} 条标注", [item.rows])} · <time dateTime={item.time}>{new Date(item.time).toLocaleString()}</time></span></div>
      </article>) : <div className="empty-state"><History size={28} /><p>{t("暂无标注操作")}</p><small>{t("成功保存后显示在这里")}</small></div>}
    </div>
    <div className="panel-footnote">{t("最近 1000 次落盘操作；撤销仅限当前文件会话。")}</div>
    {pages > 1 && <nav className="history-pagination" aria-label={t("操作历史分页")}><Button size="small" variant="ghost" disabled={current === 0} onClick={() => setPage(current - 1)}>{t("上一页")}</Button><span>{current + 1}/{pages}</span><Button size="small" variant="ghost" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>{t("下一页")}</Button></nav>}
  </Panel>;
}
