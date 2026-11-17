import type { TemplateGroup, TemplateGroupLayout } from "../../lib/contracts";
import { Checkbox, Input, Select, RadioGroup } from "../../components/ui/controls";
import { t } from "../../lib/i18n";
import { defaultGroupLayout } from "./template-model";

export function GroupLayoutEditor({
  group,
  onChange,
}: {
  group: TemplateGroup;
  onChange: (group: TemplateGroup) => void;
}) {
  const layout = { ...defaultGroupLayout, ...group.layout };
  const update = (patch: TemplateGroupLayout) =>
    onChange({ ...group, layout: { ...layout, ...patch } });
  return (
    <>
      <h3>{t("分组布局")}</h3>
      <label className="template-property-label">
        <span>{t("分组名称")}</span>
        <Input
          value={group.label}
          onChange={(e) => onChange({ ...group, label: e.target.value })}
        />
      </label>
      <Checkbox
        label={t("显示分组标题")}
        checked={group.showHeading ?? false}
        onChange={(showHeading) => onChange({ ...group, showHeading })}
      />
      <div className="template-property-pair">
        <label className="template-property-label">
          <span>{t("分组排布")}</span>
          <Select
            label={t("分组排布")}
            value={layout.mode}
            options={[
              { value: "single", label: t("纵向列表") },
              { value: "flow", label: t("横向流式") },
              { value: "grid", label: t("等宽网格") },
            ]}
            onChange={(mode) =>
              update({ mode: mode as "single" | "flow" | "grid" })
            }
          />
        </label>
        {layout.mode === "grid" && (
          <div className="template-property-label">
            <span>{t("最多列数")}</span>
            <RadioGroup
              label={t("最多列数")}
              value={String(layout.maxColumns)}
              options={[
                { value: "2", label: t("两列") },
                { value: "3", label: t("三列") },
              ]}
              onChange={(value) =>
                update({ maxColumns: value === "3" ? 3 : 2 })
              }
            />
          </div>
        )}
      </div>
      {layout.mode === "grid" && <p className="muted">{t("可用宽度不足时自动减少列数；独占一行的字段保持整行。")}</p>}
      {layout.mode === "flow" && (
        <label className="template-property-label">
          <span>{t("整行对齐")}</span>
          <Select
            label={t("整行对齐")}
            value={layout.align}
            options={[
              { value: "left", label: t("左对齐") },
              { value: "center", label: t("居中") },
              { value: "right", label: t("右对齐") },
            ]}
            onChange={(align) =>
              update({ align: align as "left" | "center" | "right" })
            }
          />
        </label>
      )}
    </>
  );
}
