import { useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";
import { Input } from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { native } from "../../lib/desktop";
import { errorText } from "../../lib/errors";
import { t } from "../../lib/i18n";
export function AnnotationExportDirectory({ value, onChange, onError }: { value?: string | null; onChange: (value: string | null) => void; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const choose = async () => {
    try {
      const chosen = await open({ directory: true, multiple: false, defaultPath: value || undefined, title: t("标注导出目录") });
      if (typeof chosen === "string") onChange(chosen);
    } catch (error) { onError(errorText(error)); }
  };
  return <div className="annotation-directory-setting">
    <Input ref={input} aria-label={t("标注导出目录")} placeholder={t("每次导出时选择")} value={value ?? ""} onChange={event => onChange(event.target.value || null)} />
    <div><Button size="small" variant="outline" disabled={!native} onClick={() => void choose()}><FolderOpen size={14} />{t("选择目录")}</Button>
      {value && <Button size="small" variant="ghost" onClick={() => { input.current?.focus(); onChange(null); }}>{t("清除")}</Button>}</div>
  </div>;
}
