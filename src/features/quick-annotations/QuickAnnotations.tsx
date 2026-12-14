import { useLayoutEffect, useRef, useState } from "react";
import { Plus, Zap, Trash2, Pencil, X, Save } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Input } from "../../components/ui/controls";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { ShortcutKeys } from "../../components/ui/kbd";
import { templateCaption } from "../templates/template-model";
import { TemplateFields } from "../templates/TemplateFields";
import { defaults } from "../../lib/annotation";
import { t } from "../../lib/i18n";
import type { AppConfig, QuickAnnotation, Template } from "../../lib/contracts";
import type { Outcome } from "../session/annotation-session";
import { captureBinding, MAX_SEQUENCE_STEPS, shortcutError } from "../shortcuts/shortcuts";
import { quickAnnotationError, prepareQuickAnnotationEdit } from "./quick-annotations";
import "./quick-annotations.css";

export function QuickAnnotations({ config, template, templateBound = true, onSave, onUse, canUse, onClose }: {
  config: AppConfig; template: Template; templateBound?: boolean; onSave: (config: AppConfig) => Promise<Outcome>;
  onUse: (preset: QuickAnnotation) => void; canUse: boolean; onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Let the launching menu finish restoring focus before moving into the drawer.
    const frame = requestAnimationFrame(() => panel.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (previous?.isConnected) previous.focus();
      else document.querySelector<HTMLElement>(`[aria-label="${t("设置菜单")}"]`)?.focus();
    };
  }, []);
  const [presets, setPresets] = useState(() => structuredClone(config.quickAnnotations ?? []));
  const [selected, setSelected] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editNotice, setEditNotice] = useState("");
  const [discard, setDiscard] = useState(false);
  const [recording, setRecording] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const dirty = JSON.stringify(presets) !== JSON.stringify(config.quickAnnotations ?? []);
  const preset = presets.find((p) => p.id === selected && p.templateId === template.id);
  const conflict = shortcutError(config.shortcuts, presets);
  const update = (patch: Partial<QuickAnnotation>) => setPresets((all) => all.map((p) => p.id === selected ? { ...p, ...patch } : p));
  const close = () => { if (!saving) { if (dirty) setDiscard(true); else onClose(); } };
  const save = async () => {
    if (recording || conflict) return;
    if (presets.some((p) => !p.name.trim())) { setError(t("请输入快捷标注名称")); return; }
    const invalid = presets.filter((p) => p.templateId === template.id).map((p) => quickAnnotationError(p, template)).find(Boolean);
    if (invalid) { setError(invalid); return; }
    setSaving(true); setError("");
    try {
      const result = await onSave({ ...config, quickAnnotations: presets });
      if (!result.ok) setError(result.error.message);
      else setEditNotice("");
    } finally { setSaving(false); }
  };
  return <aside ref={panel} tabIndex={-1} className="quick-annotations" aria-label={t("快捷标注")} onKeyDown={(e) => {
    if (e.key === "Escape" && !recording && !e.defaultPrevented) { e.stopPropagation(); close(); }
  }}>
    <header><h2><Zap size={17}/>{t("快捷标注")}</h2><IconButton label={t("关闭快捷标注")} disabled={saving} onClick={close}><X size={16}/></IconButton></header>
    <div className="quick-annotation-scroll">
      <p className="setting-hint">{t(config.annotation?.quickSaveMode === "confirm"
        ? "选取音频范围后，点击使用或按快捷键，打开预填标注，确认后保存。"
        : "选取音频范围后，点击使用或按快捷键直接保存；保存失败会保留草稿，可修改后重试。")}</p>
      <p className="setting-hint">{templateBound ? t("当前模板 {0}", [templateCaption(template)]) : t("未选择标注模板")}</p>
      <Button variant="outline" disabled={saving || presets.length >= 100} onClick={() => {
        const next = { id: crypto.randomUUID(), name: t("新建快捷标注"), templateId: template.id, binding: "", values: defaults(template), fieldIdentities: Object.fromEntries(template.fields.map(f => [f.key, f.identity ?? f.key])) };
        setPresets([...presets, next]); setSelected(next.id); setRecording(false); setError(""); setEditNotice("");
      }}><Plus size={15}/>{t("新增快捷标注")}</Button>
      {!presets.length && <p className="quick-empty">{t("还没有快捷标注，添加常用内容并绑定快捷键。")}</p>}
      <div className="quick-preset-list">{presets.map((p) => {
        const invalid = quickAnnotationError(p, template);
        return <article key={p.id} data-selected={selected === p.id}>
          <div className="quick-preset-summary"><strong>{p.name || t("未命名")}</strong><ShortcutKeys binding={p.binding}/></div>
          {invalid && <p className="setting-hint feedback-text" data-tone="warning">{invalid}</p>}
          <div className="quick-preset-actions">
            <Button size="small" variant="outline" disabled={!canUse || dirty || !!invalid || saving} onClick={() => onUse(p)}>{t("使用")}</Button>
            <IconButton label={t("编辑快捷标注 {0}", [p.name])} disabled={saving || p.templateId !== template.id} onClick={() => { setRecording(false); setError("");
              const prepared = prepareQuickAnnotationEdit(p, template);
              if (!prepared.ok) { setError(prepared.error); return; }
              setSelected(p.id);
              setEditNotice(prepared.removed.length ? t("失效字段 {0} 的旧值将在保存后移除；新字段使用默认值。", [prepared.removed.join("、")]) : "");
              setPresets((all) => all.map((item) => item.id === p.id ? prepared.preset : item)); }}><Pencil size={14}/></IconButton>
            <IconButton label={t("删除快捷标注 {0}", [p.name])} disabled={saving} onClick={() => { setPresets(presets.filter((item) => item.id !== p.id)); if (selected === p.id) { setSelected(undefined); setRecording(false); } }}><Trash2 size={14}/></IconButton>
          </div>
        </article>;
      })}</div>
      {preset && <fieldset disabled={saving} className="quick-preset-editor">
        <legend>{t("预设内容")}</legend>
        {editNotice && <p role="status" className="setting-hint feedback-text" data-tone="warning">{editNotice}</p>}
        <label>{t("名称")}<Input aria-label={t("快捷标注名称")} maxLength={100} value={preset.name} onChange={(e) => update({ name: e.target.value })}/></label>
        <div className="quick-binding"><span>{t("快捷键")}</span><Button variant="outline" data-shortcut-recorder data-escape-local={recording || undefined}
          aria-label={t("录入快捷标注快捷键")} onClick={(e) => { e.currentTarget.focus(); setSteps([]); setRecording(true); }} onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording || e.nativeEvent.isComposing || e.repeat) return;
            e.preventDefault(); e.stopPropagation();
            if (e.code === "Escape") { setRecording(false); return; }
            if (e.code === "Enter" && steps.length && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) { update({ binding: steps.join(" ") }); setRecording(false); return; }
            const binding = captureBinding(e.nativeEvent);
            if (binding) setSteps((current) => current.length < MAX_SEQUENCE_STEPS ? [...current, binding] : current);
          }}>{recording ? (steps.length ? <ShortcutKeys binding={steps.join(" ")}/> : t("请按快捷键…")) : (preset.binding ? <ShortcutKeys binding={preset.binding}/> : t("未分配"))}</Button>
          {recording && <Button variant="outline" disabled={!steps.length} onMouseDown={(e) => e.preventDefault()} onClick={() => { update({ binding: steps.join(" ") }); setRecording(false); }}>{t("完成")}</Button>}
          <Button variant="ghost" onClick={() => { update({ binding: "" }); setRecording(false); }}>{t("清除")}</Button>
        </div>
        <p className="setting-hint">{t("录入后按 Enter 确认；支持最多 4 步组合，Esc 取消录入。")}</p>
        <TemplateFields template={template} row={preset.values} onChange={(field, value) => update({ values: { ...preset.values, [field]: value } })}/>
      </fieldset>}
    </div>
    <footer>
      {(error || conflict) && <p role="alert" className="settings-error">{error || conflict}</p>}
      <p className="setting-hint feedback-text" data-tone={dirty ? "warning" : undefined}>{dirty ? t("有未保存的修改") : t("快捷标注已保存")}</p>
      <Button disabled={!dirty || saving || !!conflict || recording} onClick={() => void save()}><Save size={15}/>{t(saving ? "正在保存…" : "保存快捷标注")}</Button>
    </footer>
    <AlertDialog open={discard} onClose={() => setDiscard(false)} title={t("放弃尚未保存的修改？")} description={t("取消可继续编辑，放弃后无法恢复草稿。")}
      footer={<><AlertDialogCancel asChild><Button variant="outline">{t("继续编辑")}</Button></AlertDialogCancel><Button variant="destructive" onClick={onClose}>{t("放弃修改")}</Button></>}/>
  </aside>;
}
