import type { Template, TemplateMigrationApplied, TemplateMigrationPlan, TemplateMigrationProgress, TemplateMigrationRequest } from '../../lib/contracts';
import { errorText } from '../../lib/desktop';
export type MigrationAdapter = {
  plan(request: TemplateMigrationRequest): Promise<TemplateMigrationPlan>;
  apply(id: string): Promise<TemplateMigrationApplied>;
  status(): Promise<TemplateMigrationProgress | null>;
  recover(): Promise<TemplateMigrationApplied>;
  refresh?(): Promise<TemplateMigrationApplied>;
};
type Snapshot = { phase: 'idle' | 'checking' | 'confirm' | 'running' | 'failed' | 'recoveryRequired' | 'recovering' | 'done'; plan?: TemplateMigrationPlan; progress?: TemplateMigrationProgress; error: string; result?: TemplateMigrationApplied };
/** Own confirmation, bounded polling, stale responses and retry. The host owns rollback. */
export class TemplateMigrationSession {
  private state: Snapshot = { phase: 'idle', error: '' };
  private listeners = new Set<() => void>();
  private request?: TemplateMigrationRequest;
  private operating = false;
  private disposed = false;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private adapter: MigrationAdapter, recoveryError?: string) { if (recoveryError) this.state={phase:'recoveryRequired',error:recoveryError}; }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.disposed=false; this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private patch(value: Partial<Snapshot>) { if (this.disposed) return; this.state = { ...this.state, ...value }; this.listeners.forEach(fn => fn()); }
  private async poll(generation: number) {
    try { const progress=await this.adapter.status(); if (generation !== this.generation || this.disposed) return;
      if (progress && (this.state.phase === 'recovering' || this.state.phase === 'checking' && progress.phase === 'checking' && progress.id === this.request?.requestId || this.state.plan?.id === progress.id)) this.patch({ progress });
    } catch { /* Progress failure cannot abandon a running file transaction. Final outcome is authoritative. */ }
    if (generation === this.generation && !this.disposed) this.timer=setTimeout(() => void this.poll(generation), 150);
  }
  private startPoll() { const generation=++this.generation; void this.poll(generation); }
  private stopPoll() { ++this.generation; clearTimeout(this.timer); this.timer=undefined; }
  private failed(error: unknown) {
    const recovery=!!error && typeof error === 'object' && 'code' in error && error.code === 'MigrationRecoveryRequired';
    this.patch({ phase: recovery ? 'recoveryRequired' : 'failed', error: errorText(error) });
  }
  async prepare(request: TemplateMigrationRequest) {
    if (this.operating || this.disposed || this.state.phase === 'recoveryRequired') return;
    this.operating=true; this.request={...structuredClone(request),requestId:crypto.randomUUID()}; this.patch({phase:'checking',plan:undefined,progress:undefined,result:undefined,error:''}); this.startPoll();
    try { const plan=await this.adapter.plan(this.request); if (this.disposed) return; this.patch({plan,phase:'confirm'});
      if (!plan.renames.length && !(plan.unmappedOld.length && plan.unmappedNew.length)) await this.execute(plan);
    } catch (error) { this.failed(error); }
    finally { this.operating=false; this.stopPoll(); }
  }
  async confirm() { if (this.operating || this.disposed || this.state.phase !== 'confirm' || !this.state.plan) return;
    this.operating=true; this.startPoll(); try { await this.execute(this.state.plan); } catch (error) { this.failed(error); } finally { this.operating=false; this.stopPoll(); }
  }
  private async execute(plan: TemplateMigrationPlan) {
    this.patch({phase:'running',error:'',progress:{id:plan.id,phase:'staging',completed:0,total:plan.files+2,error:null}});
    const result=await this.adapter.apply(plan.id);
    this.patch({phase:result.migrationRecovery?'recoveryRequired':'done',result,error:result.migrationRecovery??result.documentError ?? '',progress:{id:plan.id,phase:'done',completed:plan.files,total:plan.files,error:null}});
  }
  async retry() { if (this.request) await this.prepare(this.request); }
  async remap(to: string, from: string, source: Template) {
    if (this.operating || this.state.phase !== 'confirm' || !this.state.plan || !this.request) return;
    const candidate=structuredClone(this.state.plan.template);
    const field=candidate.fields.find(f=>f.key===to);
    const old=source.fields.find(f=>f.key===from);
    if (!field || from && !old) return;
    field.identity=old ? old.identity ?? old.key : crypto.randomUUID();
    await this.prepare({candidate,expectedRevision:this.request.expectedRevision});
  }
  requireRecovery(error: string) {if(!this.operating)this.patch({phase:'recoveryRequired',error});}
  cancel() { if (this.operating || this.state.phase === 'recoveryRequired') return; this.stopPoll(); this.patch({phase:'idle',plan:undefined,progress:undefined,error:''}); }
  async recover() { if (this.operating || this.disposed) return; this.operating=true; this.patch({phase:'recovering',progress:undefined,error:''}); this.startPoll();
    try { const result=await this.adapter.recover(); this.patch({phase:'idle',result:undefined,plan:undefined,error:'',progress:undefined}); return result; }
    catch (error) { this.patch({phase:'recoveryRequired',error:errorText(error)}); }
    finally { this.operating=false; this.stopPoll(); }
  }
  dispose() { this.disposed=true; this.stopPoll(); this.listeners.clear(); this.request=undefined; }
}
