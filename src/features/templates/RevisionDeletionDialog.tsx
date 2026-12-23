import { useEffect, useMemo, useState } from "react";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/controls";
import { HoverCard } from "../../components/ui/hover-card";
import { errorText } from "../../lib/errors";
import type { DesktopClient, Template, TemplateRef, TemplateUsage, TemplateWorkspaceDetail } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { templateKey, templateRef } from "./template-model";

function WorkspaceDetails({ revisionKey, load }: {
  revisionKey: string;
  load: () => Promise<TemplateWorkspaceDetail[]>;
}) {
  const [items, setItems] = useState<TemplateWorkspaceDetail[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    load().then(details => {
      if (live) setItems(details.filter(item => templateKey(item) === revisionKey));
    }).catch(reason => { if (live) setError(errorText(reason)); });
    return () => { live = false; };
  }, [revisionKey, load]);

  return <div className="revision-workspaces">
    <strong>{t("工作区详情")}</strong>
    {error ? <div role="alert">{t(error)}</div> : !items ? <div>{t("加载中")}</div>
      : !items.length ? <div>{t("未记录工作区路径")}</div>
      : items.map((item, index) => (
        <section key={index}>
          <div className="muted">
            {item.current ? t("当前工作区") : item.open ? t("已打开") : t("已关闭")}
            {item.total > 1 && <> · {t("{0} 个来源", [item.total])}</>}
          </div>
          {!item.paths.length && <div>{t("未记录工作区路径")}</div>}
          {item.paths.map((path, i) => <div key={i} dir="auto">{path}</div>)}
          {item.total > item.paths.length && <div className="muted">{t("另有 {0} 个来源", [item.total - item.paths.length])}</div>}
        </section>
      ))}
  </div>;
}

export function RevisionDeletionDialog({
  library, base, applied, dirty, usage, workspaceDetails, busy, onClose, onDelete,
}: {
  library: Template[];
  base: Template;
  applied?: Template;
  dirty: boolean;
  usage: TemplateUsage;
  workspaceDetails: DesktopClient["templateWorkspaceDetails"];
  busy: boolean;
  onClose: () => void;
  onDelete: (references: TemplateRef[], confirmation?: string) => void;
}) {
  const [detailHost, setDetailHost] = useState<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [release, setRelease] = useState(false);
  // Radix mounts the content only after its hover delay. Share one request
  // across rows in this dialog, but let the next hover retry a failed read.
  const loadDetails = useMemo(() => {
    let request: Promise<TemplateWorkspaceDetail[]> | undefined;
    return () => request ??= (workspaceDetails?.(usage.token) ?? Promise.resolve([]))
      .catch(error => { request = undefined; throw error; });
  }, [usage.token, workspaceDetails]);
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
      <div className="revision-actions" ref={setDetailHost}>
        <Button variant="outline" size="small" disabled={busy || !older.length}
          onClick={() => select(older)}>{t("全选旧修订")}</Button>
        <Button variant="ghost" size="small" disabled={busy || !selected.length}
          onClick={() => select([])}>{t("清空选择")}</Button>
      </div>
      <div className="revision-list">
        {rows.map(({ key, item, reason, count }) => (
          <div key={key} className="revision-row">
            <Checkbox label={t("修订 r{0} · {1}", [item.revision ?? 1, item.name])}
              checked={!reason && selected.includes(key)} disabled={!!reason || busy}
              onChange={checked => select(checked ? [...selected, key] : selected.filter(id => id !== key))} />
            {count || protectedKeys.has(key) || (applied && key === templateKey(applied)) ? (
              <HoverCard container={detailHost} content={<WorkspaceDetails revisionKey={key} load={loadDetails} />}>
                <Button variant="ghost" size="small" className="revision-usage" disabled={busy}>
                  {reason || t("{0} 个已关闭工作区", [count])}
                </Button>
              </HoverCard>
            ) : reason && <span className="muted">{reason}</span>}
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
