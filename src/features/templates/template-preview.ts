import type { Row, Template } from "../../lib/contracts";
import { fieldError } from "./template-model";

/** Synchronize a scratch form with edits, preserving unrelated user-entered values. */
export function reconcileTemplatePreview(previous: Template, next: Template, row: Row): Row {
  const before = new Map(previous.fields.map(field => [field.identity ?? field.key, field]));
  return Object.fromEntries(next.fields.map(field => {
    const old = before.get(field.identity ?? field.key);
    let value = old ? row[old.key] ?? field.default : field.default;
    if (!old || old.kind !== field.kind || old.default !== field.default) value = field.default;
    // Removed choices must not linger as historical values in a new-annotation preview.
    if (fieldError(field, value, true)) {
      value = fieldError(field, field.default, true)
        ? field.kind === "multiselect" ? "[]" : field.kind === "boolean" ? "no" : ""
        : field.default;
    }
    return [field.key, value];
  }));
}
