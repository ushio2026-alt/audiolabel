import { Input, Select, Tooltip } from "../../components/ui/controls";
import type { Row, Template } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { labelFor, orderedFields } from "./template-model";
import { TemplateProperty } from "./TemplateProperty";

export function TemplateSettingsEditor({ template, row, saved, onChange }: {
  template: Template; row: Row; saved: boolean; onChange: (change: (next: Template) => void) => void;
}) {
  return <>
    <section className="template-property-section">
      <h3>{t("模板信息")}</h3>
      <TemplateProperty label={t("模板名称")}>
        <Input value={template.name} maxLength={100} onChange={e => onChange(next => { next.name = e.target.value; })} />
      </TemplateProperty>
      <TemplateProperty composite={saved} label={t("模板 ID")}
        help={t("同一模板的修订共享 ID；ID 与修订号共同确定版本。复制为独立模板会生成新 ID。")}>
        {saved ? <Tooltip content={template.id}><code className="template-identity" tabIndex={0}>{template.id}</code></Tooltip> : (
          <Input aria-label={t("模板 ID")} maxLength={80} value={template.id}
            onChange={e => onChange(next => { next.id = e.target.value; })} />
        )}
      </TemplateProperty>
    </section>
    <section className="template-property-section">
      <TemplateProperty label={t("绘图区标签")}>
        <Select label={t("绘图区标签字段")} value={template.presentation?.primaryField ?? ""}
          options={[{ value: "", label: t("通用标注标签") }, ...orderedFields(template)
            .filter(field => ["text", "select"].includes(field.kind)).map(field => ({ value: field.key, label: field.label }))]}
          onChange={value => onChange(next => { next.presentation = { primaryField: value }; })} />
      </TemplateProperty>
      <span className="template-marker-preview" aria-label={t("绘图区标签预览")}>{labelFor(template, row) || t("标注")}</span>
    </section>
  </>;
}
