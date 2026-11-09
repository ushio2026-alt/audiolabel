import { expect, it } from 'vitest';
import raw from '../../../config/templates/wake-word.json';
import defaults from '../../../config/defaults.json';
import type { AppConfig, LabelDocument, Template } from '../../lib/contracts';
import { parseTemplate } from './template-model';
import { previewTemplateMigration } from './preview-template-migration';
import { resolveQuickAnnotation } from '../quick-annotations/quick-annotations';

function fixture() {
 const old=parseTemplate(raw);old.revision=1;
 const renamed=structuredClone(old);renamed.fields[0].identity=old.fields[0].key;renamed.fields[0].key='word';
 for(const group of renamed.ui!.groups)for(const item of group.items)if(item.field===old.fields[0].key)item.field='word';
 renamed.presentation!.primaryField='word';
 let active=old;
 const config:AppConfig={...defaults as AppConfig,quickAnnotations:[{id:'q',name:'preset',templateId:old.id,binding:'',values:{wake_word:'',legacy:'untouched'}}]};
 const context={templates:[old],bindings:new Map([['closed',old]]),revisions:new Map<string,number>(),documents:new Map<string,LabelDocument>(),config,active:()=>active,activate:(value:Template)=>{active=value;},currentFile:()=>undefined};
 return {old,renamed,context,api:previewTemplateMigration(context)};
}
it('retains preset identities across forward/reverse migration and closed-workspace refresh',async()=>{
 const {old,renamed,context,api}=fixture();
 const plan=await api.planTemplateMigration!('current',[],{candidate:renamed,expectedRevision:1});
 const forward=await api.applyTemplateMigration!(plan.id);
 const preset=forward.config.quickAnnotations![0];
 expect(preset).toMatchObject({values:{word:'',legacy:'untouched'},fieldIdentities:{word:'wake_word'}});
 expect(context.bindings.get('closed')).toEqual(old);
 expect(resolveQuickAnnotation(preset,old)).toMatchObject({ok:true,preset:{values:{wake_word:'',legacy:'untouched'},fieldIdentities:{wake_word:'wake_word'}}});
 expect((await api.refreshTemplateWorkspace!('current')).config).toEqual(forward.config);
 const reversePlan=await api.planTemplateMigration!('current',[],{template:{id:old.id,revision:1},expectedRevision:2},forward.config);
 const reverse=await api.applyTemplateMigration!(reversePlan.id);
 expect(reverse.config.quickAnnotations![0]).toMatchObject({values:{wake_word:'',legacy:'untouched'},fieldIdentities:{wake_word:'wake_word'}});
 expect(resolveQuickAnnotation(reverse.config.quickAnnotations![0],forward.template)).toMatchObject({ok:true,preset:{values:{word:'',legacy:'untouched'}}});
});
it('fails preset target collisions before publishing staged documents or template bindings',async()=>{
 const {renamed,context,api}=fixture();
 context.config.quickAnnotations![0].values.word='must keep';
 context.documents.set('file',{fields:['wake_word'],rows:[{wake_word:'hello'}],revision:'old'});
 const original=structuredClone(context.documents.get('file'));
 const plan=await api.planTemplateMigration!('current',['file'],{candidate:renamed,expectedRevision:1});
 await expect(api.applyTemplateMigration!(plan.id)).rejects.toThrow();
 expect(context.documents.get('file')).toEqual(original);
 expect(context.templates).toHaveLength(1);
 expect(context.bindings.has('current')).toBe(false);
});
it('keeps already-renamed files while migrating remaining files, but rejects true collisions',async()=>{
 const {renamed,context,api}=fixture();
 const existing={fields:['start_sec','end_sec','word'],rows:[{start_sec:'0',end_sec:'1',word:'keep'}],revision:'synced'};
 context.documents.set('synced',existing);
 context.documents.set('legacy',{fields:['start_sec','end_sec','wake_word'],rows:[{start_sec:'0',end_sec:'1',wake_word:'old'}],revision:'legacy'});
 const plan=await api.planTemplateMigration!('current',['synced','legacy'],{candidate:renamed,expectedRevision:1});
 expect(plan.files).toBe(1);
 await api.applyTemplateMigration!(plan.id);
 expect(context.documents.get('synced')).toBe(existing);
 expect(context.documents.get('legacy')?.rows[0].word).toBe('old');
 const conflict=fixture();
 conflict.context.documents.set('both',{fields:['wake_word','word'],rows:[{wake_word:'old',word:'keep'}],revision:'both'});
 await expect(conflict.api.planTemplateMigration!('current',['both'],{candidate:conflict.renamed,expectedRevision:1})).rejects.toThrow('目标列');
});
