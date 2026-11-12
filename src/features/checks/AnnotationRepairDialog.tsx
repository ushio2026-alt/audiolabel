import type { RepairBatch } from "./repair-batch";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/button";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Progress } from "../../components/ui/progress";
import { Spinner } from "../../components/ui/spinner";
import type { DesktopClient, TemplateRef } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import type { CheckResult } from "./checks-session";
import { RepairSession, type Repair } from "./repair-session";
export type { Repair } from "./repair-session";
export function AnnotationRepairDialog({ issue, issues, reference, templateName, client, repair, repairBatch, onClose, concurrency = 4 }: {
  repairBatch?: RepairBatch; concurrency?: number; issue?: CheckResult; issues?: CheckResult[]; reference: TemplateRef; templateName?: string; client: DesktopClient; repair: Repair; onClose: (changed?: boolean) => void;
}) {
  const targets = useMemo(() => issues ?? (issue ? [issue] : []), [issue, issues]);
  const limit = useRef(concurrency); limit.current = concurrency;
  const callback = useRef(repair); callback.current = repair;
  const batchCallback = useRef(repairBatch); batchCallback.current = repairBatch;
  const hasBatch = !!repairBatch;
  const session = useMemo(() => new RepairSession(targets, reference,
    (id, ref) => client.planAnnotationRepair ? client.planAnnotationRepair(id, ref) : Promise.reject(new Error("当前环境不支持格式转换")),
    (id, ref, plan) => callback.current(id, ref, plan), () => limit.current,
    hasBatch ? (entries, ref, control) => batchCallback.current!(entries, ref, control) : undefined), [targets, reference, client, hasBatch]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [page, setPage] = useState(0);
  const [filesPage, setFilesPage] = useState(0);
  const [stopping, setStopping] = useState(false);
  useEffect(() => { void session.prepare(); return () => session.dispose(); }, [session]);
  const running = state.phase === "running";
  const close = () => onClose(state.completed > 0);
  const completed = state.phase === "done";
  return <AlertDialog open wide busy={running} onClose={close} title={t(targets.length > 1 ? "批量转换为模板格式" : "修复为模板格式")}
    description={t("转换已保存的标注文件；每个文件写入前保留完整备份。")}
    className="annotation-repair-dialog operation-dialog" footer={<>
      {running && targets.length > 1 && <Button variant="outline" disabled={stopping} onClick={() => { session.stop(); setStopping(true); }}>{t(stopping ? "正在停止后续转换…" : "停止后续转换")}</Button>}
      <AlertDialogCancel asChild><Button variant="outline" disabled={running}>{t(completed || state.phase === "error" || state.phase === "stopped" ? "关闭" : "取消")}</Button></AlertDialogCancel>
      {state.phase === "confirm" && <Button onClick={() => void session.confirm()}>{t("确认转换并备份")}</Button>}
    </>}>
    <div className="operation-summary" data-tone={completed ? "success" : undefined}>
      <p className="operation-target">{templateName ?? reference.id} · r{reference.revision}</p>
      <p className="operation-metrics"><strong>{state.total}</strong> {t("个文件")} · <strong>{state.rows}</strong> {t("条标注")} · {t("新增列")} <strong>{state.added.length}</strong> · {t("将移除的列")} <strong className={state.removed.length ? "operation-danger" : undefined}>{state.removed.length}</strong></p>
    </div>
    {state.prepared > 0 && <>
      <p className="operation-fields"><b>{t("将移除的列")}: </b><span className={state.removed.length ? "operation-danger" : undefined}>{state.removed.join("、") || t("无")}</span>{" · "}<b>{t("新增列")}: </b>{state.added.join("、") || t("无")}</p>
      <p className="operation-notice" data-tone="warning">{t("模板外的列及其值将被移除；新旧字段的空值按模板默认值补齐，非空值保持不变。每个文件先备份再转换。")}{targets.length > 1 && <> {t("遇错停止后续转换，已完成文件保留。")}</>}</p>
      <Collapsible className="operation-details"><CollapsibleTrigger asChild><Button variant="ghost" size="small"><ChevronDown size={14} />{t("目标列顺序与转换说明")}</Button></CollapsibleTrigger><CollapsibleContent>
        <p className="operation-fields">{state.targetFields.join(" → ")}</p>
        <p className="muted">{t("已完成文件不会因后续失败回退；可使用各文件备份恢复。转换不进入撤销历史。")}</p>
      </CollapsibleContent></Collapsible>
    </>}
    {state.prepared > 0 && <Collapsible className="operation-details"><CollapsibleTrigger asChild><Button variant="ghost" size="small"><ChevronDown size={14} />{t("待转换文件")} · {state.total}</Button></CollapsibleTrigger><CollapsibleContent>
      <div className="operation-file-list">{session.filesPage(filesPage * 50).map(file => <p className="operation-path" key={file.id}>{file.path}</p>)}</div>
      {state.prepared > 50 && <div className="checks-actions"><Button size="small" disabled={!filesPage} onClick={() => setFilesPage(filesPage - 1)}>{t("上一页")}</Button><span>{filesPage + 1}/{Math.ceil(state.prepared / 50)}</span><Button size="small" disabled={(filesPage + 1) * 50 >= state.prepared} onClick={() => setFilesPage(filesPage + 1)}>{t("下一页")}</Button></div>}
    </CollapsibleContent></Collapsible>}
    <div role="status" className="operation-status">
      <p>{state.phase === "loading" ? <><Spinner /> {t("正在读取目标格式…")} {state.prepared}/{state.total}</> : running ? t("正在备份并转换文件…") : completed ? t("转换完成") : state.phase === "stopped" ? t("已停止后续转换") : state.phase === "error" ? t("转换未完成") : t("等待确认")}
        {state.phase !== "loading" && state.phase !== "confirm" && <> · <strong>{state.completed}/{state.total}</strong></>}</p>
      {(running || completed || state.phase === "loading") && <Progress value={state.total ? 100 * (state.phase === "loading" ? state.prepared : state.completed) / state.total : null} aria-label={t("转换进度")} />}
      {state.current && <p className="operation-path muted">{state.current}</p>}
      {(state.phase === "error" || state.phase === "stopped") && <p>{t("已完成 {0} 个，剩余 {1} 个；关闭后重新检查再继续。", [state.completed, state.total - state.completed])}</p>}
    </div>
    {state.error && <p role="alert" className="operation-notice" data-tone="error">{state.error}</p>}
    {!!state.results.length && <Collapsible className="operation-details" defaultOpen={state.total === 1}><CollapsibleTrigger asChild><Button variant="ghost" size="small"><ChevronDown size={14} />{t("原文件备份")} · {state.results.length}</Button></CollapsibleTrigger><CollapsibleContent>
      <div className="operation-file-list">{state.results.slice(page * 50, (page + 1) * 50).map(result => <p className="operation-path" key={result.fileId}>{result.backup}</p>)}</div>
      {state.results.length > 50 && <div className="checks-actions"><Button size="small" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</Button><span>{page + 1}/{Math.ceil(state.results.length / 50)}</span><Button size="small" disabled={(page + 1) * 50 >= state.results.length} onClick={() => setPage(page + 1)}>{t("下一页")}</Button></div>}
    </CollapsibleContent></Collapsible>}
  </AlertDialog>;
}
