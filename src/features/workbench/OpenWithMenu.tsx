import { useEffect, useState } from "react";
import { ExternalLink, FolderOpen } from "lucide-react";
import { ContextMenuItem, ContextMenuSeparator, ContextSubmenu } from "../../components/ui/context-menu";
import { t } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import appIcon from "../../../src-tauri/icons/32x32.png";
export type FileApplication = { id: string; name: string; icon: string; preferred: boolean };
export function OpenWithMenu({ list, fileId, current, external }: {
  fileId: string; list?: (id: string) => Promise<FileApplication[]>; current: () => void;
  external?: (choose: boolean, application?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [apps, setApps] = useState<FileApplication[]>([]);
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    if (!open || !list) return;
    let live = true;
    setLoading(true); setError(""); setApps([]);
    void list(fileId).then(value => { if (live) setApps(value); }, e => { if (live) setError(errorText(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [open, fileId, list]);
  return <ContextSubmenu label={t("打开方式")} icon={<ExternalLink size={16} />} onOpenChange={setOpen}>
    {apps.map(app => <ContextMenuItem key={app.id} className="menu-item" onSelect={() => external?.(false, app.id)}>
      {app.icon ? <img width={16} height={16} alt="" src={app.icon} /> : <ExternalLink size={16}/> }<span>{app.name}</span>
      {app.preferred && <small className="muted">{t("默认")}</small>}
    </ContextMenuItem>)}
    {loading && <ContextMenuItem className="menu-item" disabled>{t("正在读取系统应用…")}</ContextMenuItem>}
    {error && <ContextMenuItem className="menu-item" disabled>{t(error)}</ContextMenuItem>}
    {!apps.length && !loading && <ContextMenuItem className="menu-item" disabled={!external} onSelect={() => external?.(false)}><ExternalLink size={16}/>{t("系统默认应用")}</ContextMenuItem>}
    <ContextMenuItem className="menu-item" onSelect={current}><img width={16} height={16} alt="" src={appIcon}/>AudioLabel</ContextMenuItem>
    <ContextMenuSeparator className="separator" />
    <ContextMenuItem className="menu-item" disabled={!external} onSelect={() => external?.(true)}><FolderOpen size={16}/>{t("其他…")}</ContextMenuItem>
  </ContextSubmenu>;
}
