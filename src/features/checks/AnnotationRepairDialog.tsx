import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { Progress } from "../../components/ui/progress";
import { Spinner } from "../../components/ui/spinner";
import type { DesktopClient, RepairPlan, TemplateRef } from "../../lib/contracts";
import { errorText } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import type { CheckResult } from "./checks-session";
export type Repair = (fileId: string, template: TemplateRef, plan: RepairPlan) => Promise<{ backup: string }>;
export function AnnotationRepairDialog({ issue, reference, client, repair, onClose }: { issue: CheckResult; reference: TemplateRef; client: DesktopClient; repair: Repair; onClose: () => void }) {
  const [plan, setPlan] = useState<RepairPlan>();
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"loading" | "confirm" | "running" | "done" | "error">("loading");
  const [backup, setBackup] = useState("");
  useEffect(() => {
    let stale = false;
    void Promise.resolve().then(() => {
      if (!client.planAnnotationRepair) throw new Error("当前环境不支持格式转换");
      return client.planAnnotationRepair(issue.fileId, reference);
    }).then(value => {
      if (stale) return;
      if (value.revision !== issue.revision) throw new Error("文件已变化，请重新检查后转换");
      setPlan(value); setPhase("confirm");
    }).catch(e => { if (!stale) { setError(errorText(e)); setPhase("error"); } });
    return () => { stale = true; };
  }, [issue, reference, client]);
  const confirm = async () => {
    if (!plan) return;
    setPhase("running"); setError("");
    try { const result = await repair(issue.fileId, reference, plan); setBackup(result.backup); setPhase("done"); }
    catch (e) { setError(errorText(e)); setPhase("error"); }
  };
  return <AlertDialog open wide busy={phase === "running"} onClose={onClose} title={t("修复为模板格式")} description={issue.fileName} className="annotation-repair-dialog" footer={<>
    <AlertDialogCancel asChild><Button variant="outline" disabled={phase === "running"}>{t(phase === "done" ? "关闭" : "取消")}</Button></AlertDialogCancel>
    {phase === "confirm" && <Button onClick={() => void confirm()}>{t("确认转换并备份")}</Button>}
  </>}>
    {phase === "loading" && <p role="status"><Spinner />{t("正在读取目标格式…")}</p>}
    {plan && <><p className="annotation-preview-path">{plan.path}</p><p>{plan.format.toUpperCase()} · {t("{0} 条标注", [plan.rows])}</p><h3>{t("目标列顺序")}</h3><pre tabIndex={0} className="annotation-preview-source">{plan.targetFields.join(" → ")}</pre>
      <p>{t("将移除的列")}: {plan.removedFields.join("、") || t("无")}</p><p>{t("新增空值列")}: {plan.addedFields.join("、") || t("无")}</p>
      <p className="feedback-text" data-tone="warning">{t("模板外的列及其值将从标注文件移除。保留列的原值不变，缺失列补空值。转换前在同目录保存完整备份。此操作不可通过撤销恢复，可使用备份恢复。")}</p></>}
    {(phase === "running" || phase === "done") && <div role="status"><p>{t(phase === "running" ? "正在备份并转换文件… 0/1" : "转换完成 1/1")}</p><Progress value={phase === "done" ? 100 : null} aria-label={t("转换进度")} />{phase === "running" && <Spinner />}</div>}
    {backup && <p className="annotation-preview-path">{t("原文件备份")}: {backup}</p>}
    {error && <p role="alert" className="checks-error">{error}</p>}
  </AlertDialog>;
}
