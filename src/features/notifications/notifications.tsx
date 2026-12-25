import { useEffect } from "react";
import { toast } from "sonner";
import { t, useLocale } from "../../lib/i18n";
export type NoticeKind = "success" | "info" | "warning" | "error" | "loading";
const active = new Map<
  string,
  { toastId: string | number; kind: NoticeKind; message: string }
>();
function Message({ message }: { message: string }) {
  useLocale();
  return <span>{t(message)}</span>;
}
/** Bounded notices; a source updates its own toast without hiding other sources. */
export function notify(kind: NoticeKind, message: string, id = message) {
  if (!message) return;
  // An operation can propagate through both the document and workspace modules.
  // Keep independent notices, but do not repeat the same failure at each layer.
  for (const [source, notice] of active) {
    if (source !== id && notice.kind === kind && notice.message === message)
      return;
  }
  if (!active.has(id) && active.size >= 8) {
    const oldest = [...active].find(([, notice]) => notice.kind !== "loading")?.[0] ?? active.keys().next().value!;
    toast.dismiss(active.get(oldest)!.toastId);
    active.delete(oldest);
  }
  const remove = () => {
    active.delete(id);
  };
  active.set(id, {
    kind,
    message,
    toastId: toast[kind](<Message message={message} />, {
      id,
      duration: kind === "loading" ? Infinity : kind === "error" ? 9000 : 6000,
      dismissible: kind !== "loading",
      closeButton: kind !== "loading",
      onDismiss: remove,
      onAutoClose: remove,
    }),
  });
}
export function dismissNotice(id: string) {
  const notice = active.get(id);
  if (!notice) return;
  active.delete(id);
  toast.dismiss(notice.toastId);
}
export function useNotice(
  message: string | undefined,
  kind: NoticeKind,
  id: string,
  event: unknown = message,
) {
  useEffect(() => {
    if (message) notify(kind, message, id);
  }, [event, kind, id, message]);
}
