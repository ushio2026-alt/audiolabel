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
