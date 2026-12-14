import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton, Input, RadioGroup, Select, Textarea } from "../../components/ui/controls";
import { Switch } from "../../components/ui/switch";
import type { Choice, Field, Template, TemplateGroup, TemplateItem, Widget } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { defaultWidget, fieldSuggestions, widgets } from "./template-model";
import { FieldControl } from "./TemplateFields";
import { TemplateProperty } from "./TemplateProperty";

const kindNames: Record<Field["kind"], string> = {
  text: "文本",
  select: "单选",
  multiselect: "多选",
  boolean: "是 / 否",
  tristate: "是 / 否 / 空值",
};
const widgetNames: Record<Widget, string> = {
  input: "输入框",
  textarea: "多行文本",
  combobox: "可搜索组合框",
  select: "下拉框",
  radio: "单选按钮组",
  checkbox: "独立复选框",
  switch: "开关",
  tristate: "三态复选框",
  checkboxGroup: "复选框组",
  multiSelect: "可搜索多选框",
};

function SuggestionLines({ field, onChange }: { field: Field; onChange: (lines: string[]) => void }) {
  const [editing, setEditing] = useState<string>();
  return <Textarea aria-label={t("建议词")} rows={3} value={editing ?? fieldSuggestions(field).join("\n")}
    onBlur={() => setEditing(undefined)}
    onChange={event => {
      setEditing(event.target.value);
      onChange(event.target.value.split("\n").filter(Boolean));
    }} />;
}

function FieldOptions({ options, onChange }: {
  options: Choice[];
  onChange: (options: Choice[]) => void;
}) {
  const add = () => {
    let n = options.length + 1;
    while (options.some(o => o.value === `option_${n}`)) n++;
    onChange([...options, { value: `option_${n}`, label: "新选项" }]);
  };
  return (
    <section className="template-property-section">
      <h3>{t("选项")}</h3>
      <div className="template-options">
        <div className="template-option-head">
          <span>{t("保存值")}</span>
          <span>{t("显示名")}</span>
        </div>
        {options.map((option, index) => (
          <div key={index}>
            <Input aria-label={t("选项 {0} 保存值", [index + 1])} value={option.value}
              onChange={e => onChange(options.map((o, i) => i === index ? { ...o, value: e.target.value } : o))} />
            <Input aria-label={t("选项 {0} 显示名", [index + 1])} value={option.label}
              onChange={e => onChange(options.map((o, i) => i === index ? { ...o, label: e.target.value } : o))} />
            <IconButton label={t("删除选项 {0}", [index + 1])}
              onClick={() => onChange(options.filter((_, i) => i !== index))}>
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
      </div>
      <Button variant="outline" disabled={options.length >= 200} onClick={add}>
        <Plus size={14} />{t("添加选项")}
      </Button>
    </section>
  );
}

function DefaultValue({ field, widget, onChange }: {
  field: Field;
  widget: Widget;
  onChange: (value: string) => void;
}) {
  const label = t("新增标注默认值");
  const empty = { value: "", label: t("空值") };
  const yesNo = [{ value: "yes", label: t("是") }, { value: "no", label: t("否") }];
  if (field.kind === "boolean")
    return <RadioGroup label={label} value={field.default} options={yesNo} onChange={onChange} />;
  if (field.kind === "tristate")
    return <Select label={label} value={field.default} options={[empty, ...yesNo]} onChange={onChange} />;

  // A long choice list should not push the field layout off screen.
  const picker = widget === "radio" ? "select" : widget === "checkboxGroup" ? "multiSelect" : widget;
  const options = picker === "select" && !field.options?.some(o => o.value === "")
    ? [empty, ...(field.options ?? [])] : field.options;
  return (
    <div className="template-default">
      <FieldControl field={{ ...field, label, options, required: false, description: undefined }}
        widget={picker} labelPlacement="hidden" value={field.default} onChange={onChange} />
    </div>
  );
}

export function FieldSettingsEditor({ template, field, item, group, onChange, onMove, onRename }: {
  template: Template;
  field: Field;
  item: TemplateItem;
  group: TemplateGroup;
  onChange: (change: (next: Template) => void) => void;
  onMove: (groupId: string) => void;
  onRename: (key: string) => void;
}) {
  const edit = (change: (field: Field, item: TemplateItem, next: Template) => void) =>
    onChange(next => {
      const target = next.fields.find(f => f.key === field.key)!;
      const layout = next.ui!.groups.find(g => g.id === group.id)!.items.find(i => i.field === field.key)!;
      change(target, layout, next);
    });
  const updateField = (patch: Partial<Field>) => edit(target => Object.assign(target, patch));
  const updateItem = (patch: Partial<TemplateItem>) => edit((_, target) => Object.assign(target, patch));
  const changeKind = (kind: Field["kind"]) => edit((target, layout, next) => {
    target.kind = kind;
    target.default = kind === "boolean" ? "no" : kind === "multiselect" ? "[]" : "";
    target.options = ["select", "multiselect"].includes(kind)
      ? [{ value: "option_1", label: "选项 1" }] : undefined;
    target.minItems = undefined;
    target.multiline = undefined;
    layout.widget = defaultWidget(target);
    if (next.presentation?.primaryField === field.key && !["text", "select"].includes(kind))
      next.presentation.primaryField = "";
  });
  const placement = item.labelPlacement ?? (item.widget === "textarea" ? "top" : "left");
  const showLabel = item.showLabel !== false;
  return <>
    <section className="template-property-section">
      <h3>{t("字段信息")}</h3>
      <TemplateProperty label={t("显示名称")}>
        <Input value={field.label} onChange={e => updateField({ label: e.target.value })} />
      </TemplateProperty>
      <TemplateProperty label={t("字段 key")} help={t("标注文件中的列名。修改后，应用模板时会先检查需要同步的文件。")}>
        <Input aria-label={t("字段 key")} value={field.key} maxLength={64} onChange={e => onRename(e.target.value)} />
      </TemplateProperty>
      <TemplateProperty label={t("填写说明")} help={t("填写标注时，悬停或聚焦标签可查看说明。隐藏标签时在控件上查看。")}>
        <Input aria-label={t("填写说明")} value={field.description ?? ""}
          onChange={e => updateField({ description: e.target.value })} />
      </TemplateProperty>
    </section>
    <section className="template-property-section">
      <h3>{t("控件与数据")}</h3>
      <TemplateProperty label={t("数据类型")} help={t("更改类型会重置控件、选项和默认值。")}>
        <Select label={t("字段数据类型")} value={field.kind}
          options={Object.entries(kindNames).map(([value, label]) => ({ value, label: t(label) }))}
          onChange={value => changeKind(value as Field["kind"])} />
      </TemplateProperty>
      <TemplateProperty label={t("显示控件")}>
        <Select label={t("字段显示控件")} value={item.widget}
          options={widgets[field.kind].map(value => ({ value, label: t(widgetNames[value]) }))}
          onChange={value => updateItem({
            widget: value as Widget,
            labelPlacement: item.labelPlacement ?? (value === "textarea" ? "top" : "left"),
          })} />
      </TemplateProperty>
      <TemplateProperty label={t("必填")} help={field.kind === "boolean" ? t("选择“否”也算已填写。") : undefined}>
        <Switch label={t("必填")} checked={field.required} onChange={required => updateField({ required })} />
      </TemplateProperty>
      {field.kind === "multiselect" && (
        <TemplateProperty label={t("最少选择数")}>
          <Input type="number" min={0} max={200} value={field.minItems ?? 0}
            onChange={e => updateField({ minItems: e.target.valueAsNumber || 0 })} />
        </TemplateProperty>
      )}
      <TemplateProperty composite label={t("默认值")} help={t("新增标注时自动填入，不影响已有标注。")}
        stacked={item.widget === "textarea"}>
        <DefaultValue field={field} widget={item.widget} onChange={value => updateField({ default: value })} />
      </TemplateProperty>
    </section>
    <section className="template-property-section">
      <h3>{t("字段布局")}</h3>
      <TemplateProperty label={t("所在分组")}>
        <Select label={t("字段所在分组")} value={group.id} onChange={onMove}
          options={template.ui!.groups.map(g => ({ value: g.id, label: g.label || t("未命名分组") }))} />
      </TemplateProperty>
      {group.layout?.mode && group.layout.mode !== "single" && (
        <TemplateProperty composite label={t("占用空间")}>
          <RadioGroup label={t("字段占用空间")} value={item.span ?? "auto"}
            options={[{ value: "auto", label: t("自动") }, { value: "full", label: t("独占一行") }]}
            onChange={span => updateItem({ span: span as TemplateItem["span"] })} />
        </TemplateProperty>
      )}
      <TemplateProperty label={t("显示标签")}>
        <Switch label={t("显示标签")} checked={showLabel} onChange={showLabel => updateItem({ showLabel })} />
      </TemplateProperty>
      {showLabel && (
        <TemplateProperty composite label={t("标签位置")}>
          <RadioGroup label={t("字段标签布局")} value={placement}
            options={[{ value: "left", label: t("左侧") }, { value: "top", label: t("上方") }]}
            onChange={value => updateItem({ labelPlacement: value as "left" | "top" })} />
        </TemplateProperty>
      )}
      {showLabel && placement === "left" && <>
        <TemplateProperty label={t("标签宽度")}>
          <Select label={t("字段标签宽度")}
            value={item.labelWidth === "auto" ? "auto" : typeof item.labelWidth === "number" ? "custom" : "default"}
            options={[{ value: "default", label: t("控件默认") }, { value: "auto", label: t("按文字自动") }, { value: "custom", label: t("自定义") }]}
            onChange={value => edit((_, target) => {
              if (value === "default") delete target.labelWidth;
              else target.labelWidth = value === "auto" ? "auto" : 104;
            })} />
        </TemplateProperty>
        {typeof item.labelWidth === "number" && (
          <TemplateProperty label={t("自定义宽度")} hint="32–320 px">
            <Input aria-label={t("字段标签宽度（px）")} type="number" min={32} max={320} step={1} value={item.labelWidth}
              onChange={e => {
                const value = e.currentTarget.valueAsNumber;
                if (Number.isFinite(value)) updateItem({ labelWidth: value });
              }} />
          </TemplateProperty>
        )}
      </>}
      {["checkbox", "tristate", "switch", "radio", "checkboxGroup"].includes(item.widget) && (
        <TemplateProperty label={t("内容对齐")}>
          <Select label={t("内容对齐")} value={item.contentAlign ?? "left"}
            options={[{ value: "left", label: t("左对齐") }, { value: "center", label: t("居中") }, { value: "right", label: t("右对齐") }]}
            onChange={value => updateItem({ contentAlign: value as TemplateItem["contentAlign"] })} />
        </TemplateProperty>
      )}
    </section>
    {field.kind === "text" && item.widget === "combobox" && (
      <section className="template-property-section">
        <TemplateProperty stacked label={t("建议词")} hint={t("每行一个，填写时也可自由输入。")}>
          <SuggestionLines field={field} onChange={suggestions => updateField({ suggestions })} />
        </TemplateProperty>
      </section>
    )}
    {["select", "multiselect"].includes(field.kind) && (
      <FieldOptions options={field.options ?? []} onChange={options => updateField({ options })} />
    )}
  </>;
}
