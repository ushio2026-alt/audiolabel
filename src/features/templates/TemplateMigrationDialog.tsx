import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AlertDialog, AlertDialogCancel } from '../../components/ui/alert-dialog';
import { ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../components/ui/collapsible';
import { Button } from '../../components/ui/button';
import { Progress } from '../../components/ui/progress';
import { Select } from '../../components/ui/controls';
import type { Template } from '../../lib/contracts';
import { t } from '../../lib/i18n';
import { useNotice } from '../notifications/notifications';
import type { TemplateMigrationSession } from './template-migration-session';
import { TemplateMigrationSession as MigrationSession } from './template-migration-session';
import type { TemplateMigrationApplied, TemplateMigrationProgress } from '../../lib/contracts';
export function TemplateMigrationDialog({session,source}:{session:TemplateMigrationSession;source:Template}) {
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot);
 useNotice(state.error, 'error', 'template-migration-error', state);
 const busy=['checking','running','recovering'].includes(state.phase);
 const progress=state.progress;
 const phases:Record<string,string>={checking:'正在检查标注文件',staging:'正在暂存并备份',committing:'正在同步字段 key',markingCommitted:'正在提交模板绑定',committed:'正在完成迁移',rollingBack:'正在回退修改',recovered:'恢复完成',recoveryRequired:'恢复未完成',done:'迁移完成'};
 return <AlertDialog open={!['idle','done'].includes(state.phase)} onClose={()=>session.cancel()} busy={busy || state.phase==='recoveryRequired'} title={t('同步工作区字段 key')} description={t('此操作修改当前工作区的标注文件，原音频保持只读。')} className="template-migration-dialog operation-dialog" footer={<>
  {state.phase!=='recoveryRequired'&&<AlertDialogCancel asChild><Button variant="outline" disabled={busy}>{t('取消')}</Button></AlertDialogCancel>}
  {state.phase==='confirm'&&<Button onClick={()=>void session.confirm()}>{t('确认备份并同步')}</Button>}
  {state.phase==='failed'&&<Button onClick={()=>void session.retry()}>{t('重新检查并重试')}</Button>}
  {state.phase==='recoveryRequired'&&<Button onClick={()=>void session.recover()}>{t('重试恢复')}</Button>}
 </>}>
  {state.plan&&<>
   <div className="operation-summary">
    <p className="operation-target">{state.plan.template.name} · r{state.plan.template.revision??1}</p>
    <p className="operation-metrics"><strong>{state.plan.files}</strong> {t('个文件')} · <strong>{state.plan.renames.length}</strong> {t('项字段重命名')} · {t('备份与暂存')} <strong>{((state.plan.backupBytes+state.plan.stagedBytes+(state.plan.workingBytes??0))/1024/1024).toFixed(2)}</strong> MiB</p>
   </div>
   {!!state.plan.renames.length&&<p className="operation-fields"><b>{t('字段变化')}：</b>{state.plan.renames.map((r,i)=><span className="operation-field-pair" key={r.from}><code>{r.from}</code> → <code className="operation-highlight">{r.to}</code>{i<state.plan!.renames.length-1?'； ':''}</span>)}</p>}
   {state.phase==='confirm'&&state.plan.unmappedOld.length>0&&state.plan.unmappedNew.map(key=><label key={key} className="template-migration-mapping"><span>{t('新字段来源')}：<b>{key}</b></span><Select label={`${t('新字段来源')}：${key}`} value="new" options={[{value:'new',label:t('新增字段，不复制旧值')},...state.plan!.unmappedOld.map(from=>({value:from,label:from}))]} onChange={from=>void session.remap(key,from==='new'?'':from,source)}/></label>)}
   <p className="operation-notice" data-tone="warning">{t('同步前备份；发生错误时回退修改并保留草稿。请关闭旧版窗口和外部标注编辑器。')}</p>
   <Collapsible className="operation-details"><CollapsibleTrigger asChild><Button variant="ghost" size="small"><ChevronDown size={14}/>{t('字段保留与兼容说明')}</Button></CollapsibleTrigger><CollapsibleContent>
    <p>{t('未知列、历史空值及时间字符串保留；缺失的标注文件不会创建。任一错误停止同步并回退，失败保留模板草稿。')}</p>
    <p className="muted">{t('含字段身份的新修订需要新构建读取。')}</p>
    {!!state.plan.unmappedOld.length&&<p className="operation-fields"><b>{t('未映射的旧字段作为未知列保留')}：</b>{state.plan.unmappedOld.join('、')}</p>}
    {!!state.plan.unmappedNew.length&&<p className="operation-fields"><b>{t('未映射的新字段按新增处理，不从旧字段复制值')}：</b>{state.plan.unmappedNew.join('、')}</p>}
   </CollapsibleContent></Collapsible>
  </>}
  {busy&&<div role="status" className="operation-status"><p>{t(phases[progress?.phase ?? 'checking'] ?? '正在处理')} · <strong>{progress?.completed ?? 0}/{progress?.total ?? '…'}</strong></p><Progress aria-label={t('字段同步进度')} value={progress?.total ? 100*progress.completed/progress.total : null}/></div>}
  {state.phase==='recoveryRequired'&&<p className="feedback-text" data-tone="error">{t('备份和事务记录已保留。恢复完成前禁止继续修改工作区；请修复磁盘、权限或外部文件冲突后重试。')}</p>}
 </AlertDialog>;
}
export function MigrationRecoveryDialog({source,error,onRecover,status}:{source:Template;error:string;onRecover:()=>Promise<TemplateMigrationApplied>;status:()=>Promise<TemplateMigrationProgress|null>}) {
 const callbacks=useRef({onRecover,status});callbacks.current={onRecover,status};
 const session=useMemo(()=>new MigrationSession({plan:async()=>{throw new Error('恢复完成前不能迁移');},apply:async()=>{throw new Error('恢复完成前不能迁移');},status:()=>callbacks.current.status(),recover:()=>callbacks.current.onRecover()},error),[error]);
 useEffect(()=>()=>session.dispose(),[session]);
 return <TemplateMigrationDialog session={session} source={source}/>;
}
