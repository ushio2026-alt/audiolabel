import { Bookmark, Check, Circle, Flag, Headphones, Heart, Star, Tag } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, Input, Select } from "../../components/ui/controls";
import { t } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import type { FileMark, MarkChange } from "./file-marks";

const icons = { tag: Tag, flag: Flag, star: Star, bookmark: Bookmark, circle: Circle, check: Check, headphones: Headphones, heart: Heart };
const labels = { tag: "标签", flag: "旗帜", star: "星形", bookmark: "书签", circle: "圆形", check: "对勾", headphones: "耳机", heart: "心形" };
export function MarkIcon({ icon }: { icon: string }) {
  const Icon = icons[icon as keyof typeof icons] ?? Tag;
  return <Icon size={14} aria-hidden="true" />;
}

export function FileMarkEditor({ definitions, fileId, save, close }: {
  definitions: FileMark[]; fileId?: string; save: (change: MarkChange) => Promise<void>; close: () => void;
}) {
  const [id, setId] = useState(""), [name, setName] = useState(""), [icon, setIcon] = useState("tag");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await save(id ? {kind: "edit", id, name, icon} : {kind: "create", name, icon, fileId});
      close();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <Dialog open busy={busy} title={t(fileId ? "新建并添加标记" : "管理文件标记")} description={t("标记名称和图标在所有工作区共用。")} onClose={close}
    footer={<><Button variant="outline" disabled={busy} onClick={close}>{t("取消")}</Button><Button disabled={busy || !name.trim()} onClick={() => void submit()}>{t("保存")}</Button></>}>
    <form className="file-mark-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!fileId && <Select label={t("选择标记")} value={id} disabled={busy} options={[{value: "", label:t("新建标记")},...definitions.map(m => ({value:m.id,label:m.name}))]}
        onChange={next => { const mark = definitions.find(m => m.id === next); setId(next); setName(mark?.name ?? ""); setIcon(mark?.icon ?? "tag"); setError(""); }} />}
      <label>{t("标记名称")}<Input maxLength={64} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
      <label>{t("标记图标")}<Select label={t("标记图标")} value={icon} onChange={setIcon} disabled={busy}
        options={Object.entries(labels).map(([value, label]) => ({value, label:t(label),icon:<MarkIcon icon={value} />}))} /></label>
      {error && <p role="alert">{t(error)}</p>}
    </form>
  </Dialog>;
}
