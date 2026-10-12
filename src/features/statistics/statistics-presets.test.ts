import { afterEach, expect, it, vi } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { parseTemplate } from "../templates/template-model";
import { bindPreset, resolvePreset, readPresets, writePresets } from "./statistics-presets";
afterEach(() => vi.unstubAllGlobals());
it("round-trips four and larger grouping presets independently of a lower current setting", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  });
  const presets = [4, 12].map((n) => ({
    id: String(n),
    name: `${n} fields`,
    query: {
      fields: Array.from({ length: n }, (_, i) => `field${i}`),
      conditions: [],
    },
  }));
  writePresets(presets);
  expect(readPresets()).toEqual(presets);
  values.set(
    "audiolabel.statistics.presets.v1",
    JSON.stringify([
      {
        ...presets[0],
        query: { ...presets[0].query, fields: Array(13).fill("bad") },
      },
    ]),
  );
  expect(() => readPresets()).toThrow("原配置已保留");
});

it('resolves saved field identities across successive key renames without changing historical storage',()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)});
 const template=parseTemplate(raw);
 const old={...template,fields:template.fields.map(f=>f.key==='wake_word'?{...f,identity:'wake_word',key:'word'}:f)};
 const next={...old,fields:old.fields.map(f=>f.key==='word'?{...f,key:'phrase'}:f)};
 const preset={id:'identity',name:'identity',query:{fields:['word'],conditions:[{field:'word',value:''}]}};
 writePresets([preset],old.id,old);
 const before=localStorage.getItem(`audiolabel.statistics.presets.v1.${encodeURIComponent(old.id)}`);
 expect(readPresets(next.id,next)[0].query).toEqual({fields:['phrase'],conditions:[{field:'phrase',value:''}]});
 expect(localStorage.getItem(`audiolabel.statistics.presets.v1.${encodeURIComponent(old.id)}`)).toBe(before);
});

it('keeps long unknown column names usable without treating them as template identities',()=>{
 const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)});
 const template=parseTemplate(raw);const unknown='x'.repeat(200);const preset={id:'unknown',name:'unknown',query:{fields:[unknown],conditions:[]}};writePresets([preset],template.id,template);expect(readPresets(template.id,template)[0].query.fields).toEqual([unknown]);
});

it('rejects a deleted identity even when another field reuses its key, and preserves it when writing other presets', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value)});
  const template = parseTemplate(raw);
  const original = {...template, fields: template.fields.map(f => f.key === 'wake_word' ? {...f, identity: 'original-word'} : f)};
  const replacement = {...template, fields: template.fields.map(f => f.key === 'wake_word' ? {...f, identity: 'replacement-word'} : f)};
  writePresets([{id: 'old', name: 'old', query: {fields: ['wake_word'], conditions: [{field: 'wake_word', value: ''}]}}], template.id, original);
  const loaded = readPresets(template.id, replacement);
  expect(loaded[0].unavailableFields).toEqual(['wake_word']);
  writePresets([...loaded, {id: 'new', name: 'new', query: {fields: ['wake_word'], conditions: []}}], template.id, replacement);
  expect(readPresets(template.id, replacement)[0].unavailableFields).toEqual(['wake_word']);
  expect(readPresets(template.id, original)[0].unavailableFields).toBeUndefined();
  expect(readPresets(template.id, original)[1].unavailableFields).toEqual(['wake_word']);
});

it('keeps identities attached to resolved keys after saving and renaming again', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value)});
  const template = parseTemplate(raw);
  const renamed = (key: string) => ({...template, fields: template.fields.map(f => f.key === 'wake_word' ? {...f, identity: 'wake_word', key} : f)});
  writePresets([{id: 'old', name: 'old', query: {fields: ['wake_word'], conditions: [{field: 'wake_word', value: ''}]}}], template.id, template);
  writePresets(readPresets(template.id, renamed('phrase')), template.id, renamed('phrase'));
  expect(readPresets(template.id, renamed('word'))[0].query).toEqual({fields: ['word'], conditions: [{field: 'word', value: ''}]});
});


it('preserves an active draft on removal and becomes usable when its missing field is explicitly removed', () => {
  const template = parseTemplate(raw);
  const draft = bindPreset({id: 'active', name: 'active', query: {fields: ['wake_word', 'note'], conditions: []}}, template);
  const changed = {...template, fields: template.fields.map(f => f.key === 'wake_word' ? {...f, identity: 'new-word'} : f)};
  const blocked = resolvePreset(draft, changed);
  expect(blocked.query).toEqual(draft.query);
  expect(blocked.unavailableFields).toEqual(['wake_word']);
  expect(resolvePreset(bindPreset({...blocked, query: {fields: ['note'], conditions: []}}, changed), changed).unavailableFields).toBeUndefined();
});

it('does not interpret inherited object properties as field identities', () => {
  const template = parseTemplate(raw);
  const draft = bindPreset({id: 'unknown', name: 'unknown', query: {fields: ['constructor', '__proto__'], conditions: []}}, template);
  expect(resolvePreset(draft, template).query).toEqual(draft.query);
  expect(resolvePreset(draft, template).unavailableFields).toBeUndefined();
});
