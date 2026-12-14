import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Keyboard, Plus, Zap, Trash2, Pencil, X, Save } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Input } from "../../components/ui/controls";
import { AlertDialog, AlertDialogCancel } from "../../components/ui/alert-dialog";
import { ShortcutKeys } from "../../components/ui/kbd";
import { templateCaption } from "../templates/template-model";
import { TemplateFields } from "../templates/TemplateFields";
import { TemplateProperty } from "../templates/TemplateProperty";
import { defaults } from "../../lib/annotation";
import { t } from "../../lib/i18n";
import type { AppConfig, QuickAnnotation, Template } from "../../lib/contracts";
import type { Outcome } from "../session/annotation-session";
import { captureBinding, MAX_SEQUENCE_STEPS, shortcutError } from "../shortcuts/shortcuts";
import { quickAnnotationError, prepareQuickAnnotationEdit } from "./quick-annotations";
import "./quick-annotations.css";

function QuickKeys({ binding }: { binding: string }) {
  return <span className="quick-keys">
    {binding.split(" ").map((step, index) => (
      <span key={index}>
        {index > 0 && <span aria-hidden="true">→</span>}
        <ShortcutKeys binding={step} />
      </span>
    ))}
  </span>;
}

function BindingEditor({ binding, steps, setSteps, onChange }: {
  binding: string;
  steps: string[] | undefined;
  setSteps: (steps?: string[]) => void;
  onChange: (binding: string) => void;
}) {
  const commit = () => {
    if (!steps?.length) return;
    onChange(steps.join(" "));
    setSteps();
  };
  const display = steps ? steps.join(" ") : binding;
  return (
    <TemplateProperty composite label={t("快捷键")}>
      <div className="quick-binding">
        <Button variant="outline" data-shortcut-recorder data-escape-local={steps ? true : undefined}
          aria-label={t("录入快捷标注快捷键")} aria-pressed={!!steps}
          onClick={e => {
            e.currentTarget.focus();
            setSteps([]);
          }}
          onBlur={() => setSteps()}
          onKeyDown={e => {
            if (!steps || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (e.code === "Escape") { setSteps(); return; }
            if (e.code === "Enter" && steps.length && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
              commit();
              return;
            }
            const part = captureBinding(e.nativeEvent);
            if (part && steps.length < MAX_SEQUENCE_STEPS) setSteps([...steps, part]);
          }}>
          {display ? <QuickKeys binding={display} /> : <><Keyboard size={15}/>{t(steps ? "请按快捷键…" : "设置快捷键")}</>}
        </Button>
        {steps ? <>
          <IconButton label={t("完成")} disabled={!steps.length} onMouseDown={e => e.preventDefault()} onClick={commit}>
            <Check size={15}/>
          </IconButton>
          <IconButton label={t("取消录入")} onMouseDown={e => e.preventDefault()} onClick={() => setSteps()}>
            <X size={15}/>
          </IconButton>
          <p className="setting-hint" role="status">{t("已录入 {0}/{1} 步，Enter 确认，Esc 取消。", [steps.length, MAX_SEQUENCE_STEPS])}</p>
        </> : binding && (
          <IconButton label={t("清除快捷键")} onClick={() => onChange("")}><X size={15}/></IconButton>
        )}
      </div>
    </TemplateProperty>
  );
}

export function QuickAnnotations({ config, template, templateBound = true, onSave, onUse, canUse, onClose }: {
  config: AppConfig; template: Template; templateBound?: boolean; onSave: (config: AppConfig) => Promise<Outcome>;
  onUse: (preset: QuickAnnotation) => void; canUse: boolean; onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const returnTo = useRef<string | undefined>(undefined);
  const [presets, setPresets] = useState(() => structuredClone(config.quickAnnotations ?? []));
  const [selected, setSelected] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [notices, setNotices] = useState(() => new Map<string, string>());
  const [discard, setDiscard] = useState(false);
  const [steps, setSteps] = useState<string[]>();
  const dirty = JSON.stringify(presets) !== JSON.stringify(config.quickAnnotations ?? []);
  const preset = presets.find(p => p.id === selected && p.templateId === template.id);
  const isNew = preset && !config.quickAnnotations?.some(p => p.id === preset.id);
  const conflict = presets.some(p => !p.name.trim())
    ? t("请输入快捷标注名称")
    : shortcutError(config.shortcuts, presets);

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Let the launching menu finish restoring focus before moving into the drawer.
    const frame = requestAnimationFrame(() => {
      if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous?.isConnected) previous.focus();
      else document.querySelector<HTMLElement>(`[aria-label="${t("设置菜单")}"]`)?.focus();
    };
  }, []);

  useLayoutEffect(() => {
    setSteps(undefined);
    if (preset) {
      nameInput.current?.focus();
      nameInput.current?.select();
    } else if (returnTo.current) {
      const rows = panel.current?.querySelectorAll<HTMLElement>("[data-preset-id]");
      const row = Array.from(rows ?? []).find(row => row.dataset.presetId === returnTo.current);
      row?.scrollIntoView?.({ block: "nearest" });
      row?.focus({ preventScroll: true });
      returnTo.current = undefined;
    }
  }, [preset?.id]);

  const update = (patch: Partial<QuickAnnotation>) => {
    setError("");
    setPresets(all => all.map(p => p.id === selected ? { ...p, ...patch } : p));
  };
  const back = () => {
    returnTo.current = selected;
    setError("");
    setSelected(undefined);
  };
  const close = () => {
    if (saving) return;
    if (dirty) setDiscard(true);
    else onClose();
  };
  const add = () => {
    const next = {
      id: crypto.randomUUID(), name: t("新建快捷标注"), templateId: template.id, binding: "",
      values: defaults(template),
      fieldIdentities: Object.fromEntries(template.fields.map(f => [f.key, f.identity ?? f.key])),
    };
    setPresets([...presets, next]);
    setSelected(next.id);
    setError("");
  };
  const edit = (item: QuickAnnotation) => {
    const prepared = prepareQuickAnnotationEdit(item, template);
    if (!prepared.ok) { setError(prepared.error); return; }
    setError("");
    if (prepared.removed.length) {
      const notice = t("失效字段 {0} 的旧值将在保存后移除；新字段使用默认值。", [prepared.removed.join("、")]);
      setNotices(previous => new Map(previous).set(item.id, notice));
    }
    setPresets(all => all.map(p => p.id === item.id ? prepared.preset : p));
    setSelected(item.id);
  };
  const save = async () => {
    if (saving || steps || conflict) return;
    for (const item of presets) {
      if (item.templateId !== template.id) continue;
      const invalid = quickAnnotationError(item, template);
      if (invalid) { setError(t("{0}：{1}", [item.name, invalid])); return; }
    }
    setSaving(true);
    setError("");
    try {
      const result = await onSave({ ...config, quickAnnotations: presets });
      if (!result.ok) setError(result.error.message);
      else {
        setSaved(true);
        setNotices(new Map());
        if (preset) back();
      }
    } finally { setSaving(false); }
  };

  return (
    <aside ref={panel} tabIndex={-1} className="quick-annotations" aria-label={t("快捷标注")}
      onKeyDown={e => {
        if (e.key !== "Escape" || steps || e.defaultPrevented || e.nativeEvent.isComposing || discard || saving) return;
        e.stopPropagation();
        if (preset) back();
        else close();
      }}>
      <header>
        {preset && <IconButton label={t("返回快捷标注列表")} disabled={saving} onClick={back}>
          <ArrowLeft size={17}/>
        </IconButton>}
        <h2>{!preset && <Zap size={17}/>}{t(!preset ? "快捷标注" : isNew ? "新建快捷标注" : "编辑快捷标注")}</h2>
        {!preset && <Button size="small" variant="outline" disabled={saving || presets.length >= 100} onClick={add}>
          <Plus size={15}/>{t("新增快捷标注")}
        </Button>}
        <IconButton label={t("关闭快捷标注")} disabled={saving} onClick={close}><X size={16}/></IconButton>
      </header>
      <div className="quick-annotation-scroll" key={preset ? `edit:${preset.id}` : "list"}>
        <p className="quick-template">
          {templateBound ? t("当前模板 {0}", [templateCaption(template)]) : t("未选择标注模板")}
          {!templateBound && preset && <span> · {t("预设使用 {0}", [templateCaption(template)])}</span>}
        </p>
        {preset ? (
          <fieldset disabled={saving} className="quick-preset-editor" aria-label={t("编辑快捷标注")}>
            {notices.has(preset.id) && <p role="status" className="setting-hint feedback-text" data-tone="warning">{notices.get(preset.id)}</p>}
            <TemplateProperty label={t("名称")}>
              <Input ref={nameInput} aria-label={t("快捷标注名称")} aria-invalid={!preset.name.trim()} maxLength={100} value={preset.name}
                onChange={e => update({ name: e.target.value })}/>
            </TemplateProperty>
            <BindingEditor binding={preset.binding} steps={steps} setSteps={setSteps}
              onChange={binding => update({ binding })} />
            <h3>{t("预设内容")}</h3>
            <TemplateFields template={template} row={preset.values} disabled={saving}
              onChange={(field, value) => update({ values: { ...preset.values, [field]: value } })}/>
          </fieldset>
        ) : <>
          <p className="setting-hint">{t(config.annotation?.quickSaveMode === "confirm"
            ? "选区后点击「使用」或按快捷键，确认后保存标注。"
            : "选区后点击「使用」或按快捷键，直接保存标注。")}</p>
          {!presets.length && <p className="quick-empty">{t("还没有快捷标注，添加常用内容并绑定快捷键。")}</p>}
          <div className="quick-preset-list">
            {presets.map(p => {
              const invalid = quickAnnotationError(p, template);
              const name = p.name.trim() || t("未命名");
              return (
                <article key={p.id} tabIndex={-1} aria-label={name} data-preset-id={p.id}>
                  <div className="quick-preset-summary">
                    <strong>{name}</strong>
                    {p.binding && <QuickKeys binding={p.binding}/>}
                  </div>
                  <div className="quick-preset-actions">
                    <Button size="small" variant="outline" disabled={!canUse || dirty || !!invalid || saving}
                      onClick={() => onUse(p)}>{t("使用")}</Button>
                    <IconButton label={t("编辑快捷标注 {0}", [name])} disabled={saving || p.templateId !== template.id}
                      onClick={() => edit(p)}><Pencil size={14}/></IconButton>
                    <IconButton label={t("删除快捷标注 {0}", [name])} disabled={saving}
                      onClick={() => {
                        setError("");
                        setPresets(presets.filter(item => item.id !== p.id));
                      }}><Trash2 size={14}/></IconButton>
                  </div>
                  {(invalid || notices.has(p.id)) && (
                    <p className="setting-hint feedback-text" data-tone="warning">{invalid || notices.get(p.id)}</p>
                  )}
                </article>
              );
            })}
          </div>
        </>}
      </div>
      <footer>
        {(error || conflict) && <p role="alert" className="settings-error">{error || conflict}</p>}
        <p className="setting-hint feedback-text" aria-live="polite" data-tone={dirty ? "warning" : undefined}>
          {dirty ? t("有未保存的修改") : saved ? t("快捷标注已保存") : t("预设数量 {0} / 100", [presets.length])}
        </p>
        <Button disabled={!dirty || saving || !!conflict || !!steps} onClick={() => void save()}>
          <Save size={15}/>{t(saving ? "正在保存…" : "保存快捷标注")}
        </Button>
      </footer>
      <AlertDialog open={discard} onClose={() => setDiscard(false)} title={t("放弃尚未保存的修改？")}
        description={t("取消可继续编辑，放弃后无法恢复草稿。")}
        footer={<><AlertDialogCancel asChild><Button variant="outline">{t("继续编辑")}</Button></AlertDialogCancel>
          <Button variant="destructive" onClick={onClose}>{t("放弃修改")}</Button></>}/>
    </aside>
  );
}
