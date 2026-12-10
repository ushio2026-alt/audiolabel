import { useState } from "react";
import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, Input } from "../../components/ui/controls";
import { AlertDialog } from "../../components/ui/alert-dialog";
import { t } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import type { FileMark, MarkChange } from "./file-marks";
import { MarkIcon, MarkIconPicker, rememberMarkIcon } from "./MarkIconPicker";

export function FileMarkEditor({ definitions, fileId, save, close }: {
  definitions: FileMark[]; fileId?: string; save: (change: MarkChange) => Promise<void>; close: () => void;
}) {
  const blank = {id:"", name:"", icon:"tag"};
  const [draft, setDraft] = useState<FileMark | null>(fileId ? blank : null);
  const [deleting, setDeleting] = useState<FileMark | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  function edit(mark: FileMark | null) { setError(""); setDraft(mark); }
  async function submit() {
    if (!draft?.name.trim() || busy) return;
    setBusy(true); setError("");
    const {id, icon, name} = draft;
    try {
      await save(id ? {kind:"edit", id, icon, name} : {kind:"create", icon, name, fileId});
      rememberMarkIcon(icon);
      if (fileId) close(); else setDraft(null);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!deleting || busy) return;
    setBusy(true); setError("");
    try { await save({kind:"delete", id:deleting.id}); setDeleting(null); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  const title = draft ? t(draft.id ? "编辑标记" : fileId ? "新建并添加标记" : "新建标记") : t("管理文件标记");
  return <>
    <Dialog open busy={busy} title={title} className="mark-manager" description={t("标记名称和图标在所有工作区共用。")} onClose={close}
      footer={draft ? <><Button variant="outline" disabled={busy} onClick={() => fileId ? close() : edit(null)}>{t("取消")}</Button>
        <Button type="submit" form="file-mark-draft" disabled={busy || !draft.name.trim()}>{t("保存")}</Button></> : <Button variant="outline" onClick={close}>{t("关闭")}</Button>}>
      {draft ? <form key={draft.id} id="file-mark-draft" className="mark-draft" onSubmit={e => {e.preventDefault(); void submit();}}>
        <fieldset disabled={busy}><div><span>{t("标记图标")}</span><MarkIconPicker save={save} value={draft.icon} onChange={icon => setDraft({...draft,icon})}/></div>
          <label>{t("标记名称")}<Input autoFocus maxLength={64} placeholder={t("输入标记名称")} value={draft.name} onChange={e => setDraft({...draft,name:e.target.value})}/></label></fieldset>
      </form> : <>
        <div className="mark-list-tools"><span>{t("文件标记")} · {definitions.length}</span><Button size="small" variant="outline" onClick={() => edit(blank)}><Plus size={15}/>{t("新建标记")}</Button></div>
        {definitions.length ? <ul className="mark-list">{definitions.map(mark => <li key={mark.id}>
          <span className="mark-swatch"><MarkIcon icon={mark.icon} size={20}/></span><span className="mark-name" title={mark.name}>{mark.name}</span>
          <Button size="icon" variant="ghost" title={t("编辑标记")} aria-label={t("编辑标记 {0}",[mark.name])} onClick={() => edit(mark)}><Pencil size={15}/></Button>
          <Button size="icon" variant="ghost" title={t("删除标记")} aria-label={t("删除标记 {0}",[mark.name])} onClick={() => {setDeleting(mark);setError("");}}><Trash2 size={15}/></Button>
        </li>)}</ul> : <div className="empty-state"><Tag size={22}/><p>{t("暂无文件标记")}</p></div>}
      </>}
      {error && !deleting && <p role="alert" className="annotation-preview-error">{t(error)}</p>}
    </Dialog>
    <AlertDialog open={!!deleting} busy={busy} title={t("删除标记 {0}",[deleting?.name ?? ""])} description={t("此标记将从所有文件上移除，音频和标注文件会保留。")}
      onClose={() => {setDeleting(null);setError("");}} footer={<><Button variant="outline" disabled={busy} onClick={() => {setDeleting(null);setError("");}}>{t("取消")}</Button>
        <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{t("删除标记")}</Button></>}>
      {error && <p role="alert">{t(error)}</p>}
    </AlertDialog>
  </>;
}
