import type { QuickAnnotation, Template } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { fieldError } from "../templates/template-model";

/** Validate before opening a draft: a preset never supplies time or unknown columns. */
export function quickAnnotationError(preset: QuickAnnotation, template: Template): string | undefined {
  if (preset.templateId !== template.id) return t("此快捷标注属于其他模板，请切换模板后使用。");
  for (const [key, value] of Object.entries(preset.values)) {
    const field = template.fields.find((f) => f.key === key);
    if (!field) return t("快捷标注的字段已变化，请重新编辑此预设。");
    const error = fieldError(field, value, true);
    if (error) return t(error);
  }
}
