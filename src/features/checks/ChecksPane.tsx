import { numberedFileName } from "../../lib/path-display";
import type { RepairBatch } from "./repair-batch";
import { ioConcurrency, type IoCapabilities, type IoConcurrency } from "../../lib/io-concurrency";
import { errorText } from "../../lib/errors";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CircleAlert, LocateFixed, SearchCheck, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Checkbox, Input, Select } from "../../components/ui/controls";
import { ScrollArea } from "../../components/ui/scroll-area";
import { t } from "../../lib/i18n";
import { checkFile, native } from "../../lib/desktop";
import type { DesktopClient, FileItem, Template } from "../../lib/contracts";
import { templateRef } from "../templates/template-model";
import { ChecksSession, defaultCheckOptions, type CheckResult } from "./checks-session";
import { AnnotationRepairDialog, type Repair } from "./AnnotationRepairDialog";
import "./checks.css";

export function ChecksPane({ client, repair, repairBatch, files, activeId, template, documentVersion, enabled, reloadVersion, dirty, onLocate, maxIssues = defaultCheckOptions.maxIssues, performance, capabilities }: {
  client?: DesktopClient; repair?: Repair; repairBatch?: RepairBatch;
  files: FileItem[]; activeId?: string; template: Template; documentVersion: number;
  enabled: boolean; reloadVersion: number; dirty: boolean; onLocate: (issue: CheckResult) => Promise<void>;
  maxIssues?: number; performance?: Partial<IoConcurrency>; capabilities?: IoCapabilities;
}) {
  const [repairIssue, setRepairIssue] = useState<CheckResult[]>();
  const reference = useMemo(() => templateRef(template), [template]);
  const limits = useRef(ioConcurrency({ performance }, capabilities)); limits.current = ioConcurrency({ performance }, capabilities);
  const session = useMemo(() => new ChecksSession(checkFile, () => limits.current.checkConcurrency), []);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [scope, setScope] = useState("current");
  const [options, setOptions] = useState(defaultCheckOptions);
  const [checkedVersion, setCheckedVersion] = useState(documentVersion);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const viewport = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLOListElement>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const running = state.phase === "running";
  const stale = checkedVersion !== documentVersion;
  const pageCount = Math.max(1, Math.ceil(state.issues.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const changePage = (next: number) => {
    setPage(next);
    if (viewport.current && results.current) viewport.current.scrollTop = results.current.offsetTop;
  };
  useEffect(() => () => session.dispose(), [session]);
  useEffect(() => { if (!enabled) session.cancel(); }, [enabled, session]);
  const fileScope = files.map(file => file.id).join("\0");
  useEffect(() => { session.cancel(); }, [fileScope, reloadVersion, session]);
  const run = () => {
    setPage(0); setLocateError(""); setCheckedVersion(documentVersion);
    void session.run(scope === "current" ? files.filter(file => file.id === activeId) : files, templateRef(template), { ...options, maxIssues });
  };
  useEffect(() => { if (reloadVersion > 0 && enabled) run(); }, [reloadVersion]);
  return <section className="checks-pane" aria-label={t("标注检查")}>
    <ScrollArea className="checks-scroll" viewportRef={viewport} aria-label={t("检查选项与结果")}>
    <div className="checks-scroll-content">
    <div className="checks-controls">
      <p>{t("只检查已保存的标注，不自动修改。历史空值、重叠和异常时长作为提示。")}</p>
      {!native && <p>{t("浏览器演示仅检查演示标注；真实文件校验由桌面端执行。")}</p>}
      <label>{t("检查范围")}<Select label={t("检查范围")} value={scope} onChange={setScope} disabled={running} options={[{ value: "current", label: t("当前文件") }, { value: "workspace", label: t("当前工作区") }]} /></label>
      <div className="checks-duration">
        <label>{t("最短时长（秒）")}<Input type="number" min={0} max={86400} step="0.01" value={options.minDuration} disabled={running} onChange={e => setOptions({ ...options, minDuration: e.currentTarget.valueAsNumber })} /></label>
        <label>{t("最长时长（秒）")}<Input type="number" min={0} max={86400} step="0.1" value={options.maxDuration} disabled={running} onChange={e => setOptions({ ...options, maxDuration: e.currentTarget.valueAsNumber })} /></label>
      </div>
      <div className="checks-toggles">
        <Checkbox label={t("标注文件格式与当前模板匹配")} checked={!!options.templateFormat} disabled={running} onChange={templateFormat => setOptions({ ...options, templateFormat })} />
        <Checkbox label={t("提示标注重叠")} checked={options.overlaps} disabled={running} onChange={overlaps => setOptions({ ...options, overlaps })} />
        <Checkbox label={t("每个文件仅一条标注")} checked={options.singleRecord} disabled={running} onChange={singleRecord => setOptions({ ...options, singleRecord })} />
      </div>
      {dirty && <p className="feedback-text" data-tone="warning">{t("存在未保存编辑，检查结果不包含草稿。")}</p>}
      <div className="checks-actions"><Button variant="outline" onClick={run} disabled={running || !files.length || (scope === "current" && !activeId)}><SearchCheck size={15} />{t("开始检查")}</Button>{running && <Button variant="ghost" onClick={session.cancel}><X size={15} />{t("取消")}</Button>}</div>
    </div>
    <div role="status" className="checks-summary">
      {state.phase === "idle" ? t("选择范围后开始检查") : <>
        <p className="checks-summary-progress"><span>{t("已检查 {0}/{1} 个文件", [state.scanned, state.total])}</span>{" · "}
        <span className="checks-counts"><span data-severity={state.errors ? "error" : undefined}>{t("错误 {0}", [state.errors])}</span><span data-severity={state.warnings ? "warning" : undefined}>{t("提示 {0}", [state.warnings])}</span></span>
        {state.phase === "ready" && <span> · {t("检查完成")}</span>}</p>
        {state.phase === "cancelled" && <span className="feedback-text" data-tone="warning">{t("检查已取消，以下为部分结果")}</span>}
        {state.emptyFiles > 0 && <span>{t("{0} 个文件没有标注，不视为错误", [state.emptyFiles])}</span>}
      </>}
      {state.error && <span className="checks-error">{t(state.error)}</span>}
      {checkedVersion !== documentVersion && state.phase !== "idle" && <span className="feedback-text" data-tone="warning">{t("文件或标注已变化，结果可能过期，请重新检查。")}</span>}
      {state.issueCount > state.issues.length && <span className="checks-truncated">{t("已保留 {0}/{1} 项；可在设置 → 标注 → 标注检查中提高上限后重新检查。", [state.issues.length, state.issueCount])}</span>}
    </div>
    {client && repair && state.repairTargets.length > 0 && <div className="checks-batch-action">
      <Button variant="outline" disabled={running || dirty || stale || state.phase !== "ready"} onClick={() => setRepairIssue(state.repairTargets)}>{t("一键转换 {0} 个不匹配文件", [state.repairTargets.length])}</Button>
      <p className="muted">{t("包含本次完整检查发现的所有格式不匹配文件，不受分页和结果条数上限限制。")}</p>
    </div>}
    {locateError && <p role="alert" className="checks-error">{locateError}</p>}
    <ol ref={results} className="check-results" start={currentPage * pageSize + 1}>
      {state.issues.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((issue, index) => <li key={`${currentPage}-${index}`} data-severity={issue.severity}>
        <div className="check-issue-title">{issue.severity === "error" ? <CircleAlert size={15} /> : <AlertTriangle size={15} />}<strong>{numberedFileName(issue.fileName, issue.ordinal)}</strong></div>
        <p>{issue.kind === "template-format" ? t("模板格式不匹配") : issue.row === null ? t("文件读取或格式错误") : t("第 {0} 条标注", [issue.row + 1])} · {t(issue.message)}</p>
        {issue.kind === "template-format" && client && repair && <Button size="small" variant="outline" disabled={running || dirty || stale} onClick={() => setRepairIssue([issue])}>{t("修复为模板格式")}</Button>}
        <Button size="small" variant="ghost" disabled={locating || dirty} onClick={async () => {
          setLocating(true); setLocateError("");
          try { await onLocate(issue); } catch (error) { setLocateError(errorText(error)); }
          finally { setLocating(false); }
        }}><LocateFixed size={14} />{t("定位")}</Button>
      </li>)}
    </ol>
    </div>
    </ScrollArea>
    {state.issues.length > 0 && <nav className="checks-pagination" aria-label={t("检查结果分页")}>
      <div className="checks-actions">
        <Button size="small" variant="outline" disabled={currentPage === 0} onClick={() => changePage(currentPage - 1)}>{t("上一页")}</Button>
        <span>{t("第 {0}/{1} 页", [currentPage + 1, pageCount])}</span>
        <Button size="small" variant="outline" disabled={currentPage + 1 >= pageCount} onClick={() => changePage(currentPage + 1)}>{t("下一页")}</Button>
      </div>
      <label className="checks-page-size">{t("每页")}<Select label={t("每页结果数")} value={String(pageSize)} onChange={value => { setPageSize(Number(value)); changePage(0); }} options={[20, 50, 100].map(value => ({ value: String(value), label: t("{0} 项", [value]) }))} /></label>
    </nav>}
    {repairIssue && client && repair && <AnnotationRepairDialog concurrency={limits.current.repairPreflightConcurrency} issues={repairIssue} templateName={template.name} reference={reference} client={client} repair={repair} repairBatch={repairBatch} onClose={changed => { setRepairIssue(undefined); if (changed) run(); }} />}
  </section>;
}
