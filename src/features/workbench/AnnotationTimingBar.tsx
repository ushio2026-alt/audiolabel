import { useEffect, useState } from "react";
import { Check, X, Clock3, CircleAlert } from "lucide-react";
import { IconButton } from "../../components/ui/controls";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { t } from "../../lib/i18n";
import type { AnnotationSession, Draft, Failure } from "../session/annotation-session";
export function AnnotationTimingBar({ session, draft, busy, error }: { session: AnnotationSession; draft: Draft; busy: boolean; error?: Failure }) {
  const [details, setDetails] = useState(false);
  useEffect(() => { if (error) setDetails(true); }, [error]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (busy || e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); session.cancelDraft(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void session.submit(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [session, busy]);
  return <section className="annotation-timing-actions" aria-label={t("调整标注时间")}>
    <Popover open={details} onOpenChange={setDetails}>
      <PopoverTrigger asChild>
        <IconButton label={t(error ? "时间保存失败，查看详情" : "时间修改未保存，查看详情")} className="annotation-timing-status" data-error={!!error}>
          {error ? <CircleAlert size={16} /> : <Clock3 size={16} />}
        </IconButton>
      </PopoverTrigger>
      <PopoverContent className="annotation-timing-details" align="end" onOpenAutoFocus={event => event.preventDefault()}>
        <strong>{t("调整标注 {0} 的时间", [(draft.index ?? 0) + 1])}</strong>
        <p className="annotation-timing-range">{draft.start.toFixed(3)} – {draft.end.toFixed(3)} s</p>
        <p className="muted">{t("未保存 · 可拖动边界并试听")}</p>
        {error && <p role="alert" className="feedback-text" data-tone="error">{error.message}</p>}
      </PopoverContent>
    </Popover>
    <IconButton label={t("取消时间修改")} disabled={busy} onClick={() => session.cancelDraft()}><X size={16} /></IconButton>
    <IconButton label={t(busy ? "正在保存…" : "保存时间")} className="annotation-timing-save" disabled={busy || !draft.changed} onClick={() => void session.submit()}><Check size={16} /></IconButton>
  </section>;
}
