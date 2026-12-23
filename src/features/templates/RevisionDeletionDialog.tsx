import { useState } from "react";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/controls";
import type { Template, TemplateRef, TemplateUsage } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { templateKey, templateRef } from "./template-model";

export function RevisionDeletionDialog({
  library, base, applied, dirty, usage, busy, onClose, onDelete,
}: {
  library: Template[];
  base: Template;
  applied?: Template;
  dirty: boolean;
  usage: TemplateUsage;
  busy: boolean;
  onClose: () => void;
  onDelete: (references: TemplateRef[], confirmation?: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [release, setRelease] = useState(false);
  const protectedKeys = new Set(usage.protected.map(templateKey));
  const counts = new Map<string, number>();
  for (const ref of usage.bindings) {
    const key = templateKey(ref);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows = library.filter(item => item.id === base.id)
    .sort((a, b) => (b.revision ?? 1) - (a.revision ?? 1))
    .map(item => {
      const key = templateKey(item);
      const reason = applied && key === templateKey(applied) ? t("当前工作区已应用")
        : protectedKeys.has(key) ? t("打开的工作区正在使用")
        : dirty && key === templateKey(base) ? t("有未保存的修改")
        : library.length === 1 ? t("至少保留一个模板修订") : "";
      return { key, item, reason, count: counts.get(key) ?? 0 };
    });
  const older = rows.slice(1).filter(row => !row.reason).map(row => row.key);
  const targets = rows.filter(row => !row.reason && selected.includes(row.key));
  const count = targets.reduce((sum, row) => sum + row.count, 0);
  const select = (keys: string[]) => {
    setSelected(keys);
    setRelease(false);
  };
  const emptyLibrary = targets.length === library.length;
  return (
    <AlertDialog open busy={busy} onClose={onClose} className="revision-deletion"
      title={t("删除模板修订")}
      description={t("可选择多个修订。删除后无法恢复，已有标注文件不受影响。")}
      footer={<>
        <AlertDialogCancel asChild><Button variant="outline" disabled={busy}>{t("取消")}</Button></AlertDialogCancel>
        <Button variant="destructive" disabled={busy || !targets.length || emptyLibrary || (count > 0 && !release)}
          onClick={() => onDelete(targets.map(row => templateRef(row.item)), count ? usage.token : undefined)}>
          {t("删除所选（{0}）", [targets.length])}
        </Button>
      </>}>
      <div className="revision-actions">
        <Button variant="outline" size="small" disabled={busy || !older.length}
          onClick={() => select(older)}>{t("全选旧修订")}</Button>
        <Button variant="ghost" size="small" disabled={busy || !selected.length}
          onClick={() => select([])}>{t("取消全选")}</Button>
      </div>
      <div className="revision-list">
        {rows.map(({ key, item, reason, count }) => (
          <div key={key} className="revision-row">
            <Checkbox label={t("修订 r{0} · {1}", [item.revision ?? 1, item.name])}
              checked={!reason && selected.includes(key)} disabled={!!reason || busy}
              onChange={checked => select(checked ? [...selected, key] : selected.filter(id => id !== key))} />
            <span className="muted">{reason || (count ? t("{0} 个已关闭工作区", [count]) : "")}</span>
          </div>
        ))}
      </div>
      {emptyLibrary ? <p role="alert">{t("至少保留一个模板修订")}</p> : count > 0 && (
        <Checkbox label={t("同时解除 {0} 个已关闭工作区的绑定，下次打开时重新选择模板。", [count])}
          checked={release} disabled={busy} onChange={setRelease} />
      )}
    </AlertDialog>
  );
}
