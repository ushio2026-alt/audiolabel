import { useEffect } from "react";
import { Check, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { t } from "../../lib/i18n";
import type { AnnotationSession, Draft, Failure } from "../session/annotation-session";
export function AnnotationTimingBar({ session, draft, busy, error }: { session: AnnotationSession; draft: Draft; busy: boolean; error?: Failure }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (busy || e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); session.cancelDraft(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void session.submit(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [session, busy]);
  return <section className="annotation-timing-editor" aria-label={t("调整标注时间")}>
    <div className="annotation-timing-actions"><strong>{t("调整标注 {0} 的时间", [(draft.index ?? 0) + 1])}</strong>
      <span className="annotation-timing-range">{draft.start.toFixed(3)} – {draft.end.toFixed(3)} s</span>
      <span className="muted">{t("未保存 · 可拖动边界并试听")}</span>
      <span className="annotation-timing-buttons"><Button size="small" variant="outline" disabled={busy} onClick={() => session.cancelDraft()}><X size={14} />{t("取消")}</Button>
      <Button size="small" disabled={busy || !draft.changed} onClick={() => void session.submit()}><Check size={14} />{t(busy ? "正在保存…" : "保存时间")}</Button></span>
    </div>
    {error && <p role="alert" className="feedback-text" data-tone="error">{error.message}</p>}
  </section>;
}
