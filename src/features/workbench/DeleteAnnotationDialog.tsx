import { numberedFileName } from "../../lib/path-display";
import { useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import type { AnnotationDeletePlan, FileItem } from "../../lib/contracts";
import { errorText } from "../../lib/errors";
import { t } from "../../lib/i18n";

export function DeleteAnnotationDialog({ file, read, remove, onClose }: {
  file: FileItem;
  read: (fileId: string) => Promise<AnnotationDeletePlan>;
  remove: (fileId: string, plan: AnnotationDeletePlan) => Promise<void>;
  onClose: () => void;
}) {
  const callbacks = useRef({ read, remove, onClose }); callbacks.current = { read, remove, onClose };
  const [plan, setPlan] = useState<AnnotationDeletePlan>();
  const [phase, setPhase] = useState<"loading" | "ready" | "deleting" | "error">("loading");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    setPhase("loading"); setPlan(undefined); setError("");
    void callbacks.current.read(file.id).then(value => {
      if (!cancelled) { setPlan(value); setPhase("ready"); }
    }, error => { if (!cancelled) { setError(errorText(error)); setPhase("error"); } });
    return () => { cancelled = true; };
  }, [file.id, attempt]);
  const confirm = async () => {
    if (writing.current || phase !== "ready" || !plan?.exists) return;
    writing.current = true; setPhase("deleting");
    try {
      await callbacks.current.remove(file.id, plan);
      if (live.current) callbacks.current.onClose();
    } catch (error) {
      if (live.current) { setError(errorText(error)); setPhase("error"); }
    } finally { writing.current = false; }
  };
  return <AlertDialog open busy={phase === "deleting"} onClose={onClose} className="operation-dialog"
    title={t("删除匹配的标注文件")} description={t("删除当前实际读取的标注文件。若另有读取来源，删除后会重新查找；请核对完整路径。")}
    footer={<>
      <AlertDialogCancel asChild><Button variant="outline" disabled={phase === "deleting"}>{t("取消")}</Button></AlertDialogCancel>
      {phase === "error" && <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{t("重新读取")}</Button>}
      <Button variant="destructive" disabled={phase !== "ready" || !plan?.exists} onClick={() => void confirm()}>{t(phase === "deleting" ? "正在删除…" : "确认删除")}</Button>
    </>}>
    <p className="operation-path"><b>{t("音频文件")}：</b>{numberedFileName(file.name, file.ordinal)}</p>
    {plan && <>
      <div className="operation-summary"><p className="operation-target">{plan.name}</p><p className="operation-metrics">{t("文件大小")}：<strong>{plan.bytes.toLocaleString()}</strong> B</p></div>
      <p className="operation-path"><b>{t("完整路径")}：</b>{plan.path}</p>
      {!plan.exists && <p role="status">{t("未找到匹配的标注文件，无需删除。")}</p>}
      {plan.exists && <p className="operation-notice" data-tone="warning">{t("永久删除此标注文件，不移入废纸篓，不能撤销。原音频、已有备份及锁文件保留。")}</p>}
    </>}
    {(phase === "loading" || phase === "deleting") && <p role="status"><Spinner /> {t(phase === "loading" ? "正在读取标注文件…" : "正在删除…")}</p>}
    {error && <p role="alert" className="operation-notice" data-tone="error">{t(error)}</p>}
  </AlertDialog>;
}
