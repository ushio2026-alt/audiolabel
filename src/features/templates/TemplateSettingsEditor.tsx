import { Info } from "lucide-react";
import { Input, Select, Tooltip } from "../../components/ui/controls";
import type { Row, Template } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { labelFor, orderedFields } from "./template-model";

/** Template-wide properties use the same inspector as groups and fields. */
export function TemplateSettingsEditor({ template, row, saved, onChange }: {
  template: Template; row: Row; saved: boolean; onChange: (change: (next: Template) => void) => void;
}) {
  return <>
    <label className="template-property-label">
      <span>{t("模板名称")}</span>
      <Input value={template.name} maxLength={100} onChange={e => onChange(next => { next.name = e.target.value; })} />
    </label>
    <div className="template-property-label template-identity">
      <span className="template-identity-label">{t("模板 ID")}
        <Tooltip content={t("同一模板的修订共享 ID；ID 与修订号共同确定版本。复制为独立模板会生成新 ID。") }>
          <span tabIndex={0} role="img" aria-label={t("模板身份说明")}><Info size={14} /></span>
        </Tooltip>
      </span>
      {saved ? <Tooltip content={template.id}><code tabIndex={0}>{template.id}</code></Tooltip> : <Input aria-label={t("模板 ID")} maxLength={80} value={template.id}
        onChange={e => onChange(next => { next.id = e.target.value; })} />}
    </div>
    <section className="template-property-section">
      <div className="template-property-label">
        <span>{t("绘图区标签")}</span>
        <Select label={t("绘图区标签字段")} value={template.presentation?.primaryField ?? ""}
          options={[{ value: "", label: t("通用标注标签") }, ...orderedFields(template)
            .filter(field => ["text", "select"].includes(field.kind)).map(field => ({ value: field.key, label: field.label }))]}
          onChange={value => onChange(next => { next.presentation = { primaryField: value }; })} />
      </div>
      <span className="template-marker-preview" aria-label={t("绘图区标签预览")}>{labelFor(template, row) || t("标注")}</span>
    </section>
  </>;
}
