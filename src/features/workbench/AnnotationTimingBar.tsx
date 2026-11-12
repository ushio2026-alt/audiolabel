import { useEffect, useState } from "react";
import { Check, X, CircleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import type { Range } from "../timeline/model";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { t } from "../../lib/i18n";
import type { AnnotationSession, Draft, Failure } from "../session/annotation-session";
export function AnnotationTimingBar({ session, draft, range, busy, error }: { session: AnnotationSession; draft: Draft; range: Range; busy: boolean; error?: Failure }) {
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
        <Button variant="ghost" size="small" aria-label={t(error ? "时间保存失败，查看详情" : "时间修改未保存，查看详情")} className="annotation-timing-range" aria-description={`${range[0].toFixed(3)} – ${range[1].toFixed(3)} s`} data-error={!!error}>
          {error && <CircleAlert size={16} />}
          <span>{range[0].toFixed(3)} – {range[1].toFixed(3)} s</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="annotation-timing-details" align="end" onOpenAutoFocus={event => event.preventDefault()}>
        <strong>{t("调整标注 {0} 的时间", [(draft.index ?? 0) + 1])}</strong>
        <p className="muted">{t("未保存 · 可拖动边界并试听")}</p>
        {error && <p role="alert" className="feedback-text" data-tone="error">{error.message}</p>}
      </PopoverContent>
    </Popover>
    <Button variant="ghost" size="small" aria-label={t("取消时间修改")} disabled={busy} onClick={() => session.cancelDraft()}><X size={16} />{t("取消")}</Button>
    <Button variant="ghost" size="small" aria-label={t(busy ? "正在保存…" : "保存时间")} className="annotation-timing-save" disabled={busy || !draft.changed} onClick={() => void session.submit()}><Check size={16} />{t(busy ? "正在保存…" : "保存")}</Button>
  </section>;
}
