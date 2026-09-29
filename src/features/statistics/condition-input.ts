import type { Choice, Field } from "../../lib/contracts";

/** Classifies serialized fields by kind, not by the presence of an options array. */
export function conditionInput(
  field: Field | undefined,
  observed: string[] = [],
) {
  const options: Choice[] =
    field?.kind === "boolean" || field?.kind === "tristate"
      ? [
          { value: "yes", label: "是" },
          { value: "no", label: "否" },
        ]
      : field?.kind === "select" || field?.kind === "multiselect"
        ? (field.options ?? []).filter((o) => o.value !== "")
        : [];
  return {
    options,
    initialValue:
      options.find((o) => o.value === field?.default)?.value ??
      options[0]?.value ??
      "",
    suggestions: [
      ...new Set([
        ...(field?.suggestions ?? []),
        ...(field?.default ? [field.default] : []),
        ...observed,
      ]),
    ]
      .filter((s) => s !== "" && s.length <= 2000)
      .slice(0, 100),
  };
}
