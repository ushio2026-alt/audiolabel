import type { AppConfig, DesktopClient, LabelDocument, Template, TemplateMigrationPlan } from '../../lib/contracts';
import { parseTemplate, templateKey, templateHeaders } from './template-model';
import { resolveQuickAnnotation } from '../quick-annotations/quick-annotations';
/** Session-only Adapter. It neither accesses files nor claims durable crash recovery. */
export function previewTemplateMigration(context: { templates: Template[]; bindings: Map<string, Template>; revisions: Map<string,number>; documents: Map<string,LabelDocument>; config: AppConfig; active(): Template; activate(template: Template): void; currentFile(): string | undefined }) {
 let pending: {summary:TemplateMigrationPlan;workspace:string;documents:Map<string,LabelDocument>;observed:Map<string,string>;head:number;newRevision:boolean;active:string;config:AppConfig} | undefined;
 const api: Pick<DesktopClient,'planTemplateMigration'|'applyTemplateMigration'|'templateMigrationStatus'|'recoverTemplateMigration'|'refreshTemplateWorkspace'> = {
  async planTemplateMigration(workspace,fileIds,request,configuration) {
   pending=undefined;
   const current=context.active();const head=Math.max(0,...context.templates.filter(t=>t.id===(request.candidate?.id??request.template?.id)).map(t=>t.revision??1));
   const target=request.candidate ? {...parseTemplate(request.candidate),revision:Math.max(head,context.revisions.get(request.candidate.id)??0)+1} : context.templates.find(t=>templateKey(t)===`${request.template?.id}:${request.template?.revision}`);
   if (!target) throw new Error('模板修订不存在');
   if (request.candidate&&head!==request.expectedRevision) throw new Error('模板库已变化，请重新检查');
   const renames=current.fields.flatMap(f=>{const next=target.fields.find(v=>(v.identity??v.key)===(f.identity??f.key));return next&&next.key!==f.key?[{from:f.key,to:next.key}]:[];});
   const staged=new Map<string,LabelDocument>(),observed=new Map<string,string>();let backupBytes=0;
   for (const id of new Set(fileIds)) { const doc=context.documents.get(id);if (!doc) continue;observed.set(id,JSON.stringify(doc));
    for (const r of renames) if (doc.fields.includes(r.from) && doc.fields.includes(r.to)) throw new Error(`目标列 ${r.to} 已存在，未覆盖`);
    if (!renames.some(r=>doc.fields.includes(r.from))) continue;
    const map=new Map(renames.map(r=>[r.from,r.to]));staged.set(id,{...doc,fields:doc.fields.map(k=>map.get(k)??k),rows:doc.rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[map.get(k)??k,v]))),revision:`migration-${crypto.randomUUID()}`});backupBytes+=new TextEncoder().encode(JSON.stringify(doc)).length;
   }
   const oldIdentity=new Set(current.fields.map(f=>f.identity??f.key)),newIdentity=new Set(target.fields.map(f=>f.identity??f.key));
   const summary={id:request.requestId??crypto.randomUUID(),renames,files:staged.size,backupBytes,stagedBytes:new TextEncoder().encode(JSON.stringify([...staged.values()])).length,unmappedOld:current.fields.filter(f=>!newIdentity.has(f.identity??f.key)).map(f=>f.key),unmappedNew:target.fields.filter(f=>!oldIdentity.has(f.identity??f.key)).map(f=>f.key),template:structuredClone(target)};
   pending={summary,workspace,documents:staged,observed,head,newRevision:!!request.candidate,active:templateKey(current),config:structuredClone(configuration??context.config)};
   return structuredClone(summary);
  },
  async applyTemplateMigration(id) {
   const plan=pending;pending=undefined;
   if (!plan||plan.summary.id!==id||plan.active!==templateKey(context.active())||plan.head!==Math.max(0,...context.templates.filter(t=>t.id===plan.summary.template.id).map(t=>t.revision??1))) throw new Error('计划已失效，请重新检查');
   for (const [id,observed] of plan.observed) if (JSON.stringify(context.documents.get(id))!==observed) throw {code:'MigrationRolledBack',message:'文件已变化，未写入；草稿保留，请重新检查'};
   const template=plan.summary.template;
   const config=structuredClone(plan.config);
   if (template.id===context.active().id) config.quickAnnotations=config.quickAnnotations?.map(preset=>{
    if(preset.templateId!==template.id)return preset;
    const resolved=resolveQuickAnnotation(preset,template,context.active());
    if(!resolved.ok)throw new Error(resolved.error);
    return resolved.preset;
   });
   for (const [id,doc] of plan.documents) context.documents.set(id,doc);
   if (plan.newRevision) {context.templates.push(template);context.revisions.set(template.id,template.revision??1);}
   context.bindings.set(plan.workspace,template);context.config=structuredClone(config);context.activate(template);
   const file=context.currentFile();
   return {template,templateBound:true,config,document:file ? context.documents.get(file)??{fields:templateHeaders(template),rows:[],revision:'preview-0'} : null,documentError:null};
  },
  async refreshTemplateWorkspace(workspace){const template=context.bindings.get(workspace)??context.active();context.activate(template);const file=context.currentFile();return {template,templateBound:context.bindings.has(workspace),config:context.config,document:file?context.documents.get(file)??{fields:templateHeaders(template),rows:[],revision:'preview-0'}:null,documentError:null};},
  async templateMigrationStatus(){return null;},
  async recoverTemplateMigration(){throw new Error('浏览器演示无磁盘事务，请在桌面应用恢复');},
 };
 return api;
}
