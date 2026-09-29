import type { Row, Template } from "./contracts";

export function defaults(template: Template): Row {
  return Object.fromEntries(
    template.fields.map((field) => [field.key, field.default]),
  );
}
export function makeRow(
  template: Template,
  draft: Row,
  start: number,
  end: number,
  duration: number,
  sampleRate: number,
): Row {
  const first = Math.round(start * sampleRate);
  const last = Math.round(end * sampleRate);
  if (
    ![start, end, duration, sampleRate].every(Number.isFinite) ||
    sampleRate <= 0 ||
    first < 0 ||
    last > Math.round(duration * sampleRate) ||
    last - first < Math.ceil((sampleRate * template.minimumDurationMs) / 1000)
  )
    throw new Error(
      `选区至少 ${template.minimumDurationMs}ms，且必须在音频范围内`,
    );
  for (const field of template.fields) {
    const value = draft[field.key] ?? "";
    if (
      (field.required ||
        ["wake_word", "speaker_type", "acoustic_environment"].includes(
          field.key,
        )) &&
      !value.trim()
    )
      throw new Error(`请填写${field.label}`);
    if (
      field.kind === "select" &&
      !field.options?.some((option) => option.value === value)
    )
      throw new Error(`请选择有效的${field.label}`);
    if (field.kind === "boolean" && !["yes", "no"].includes(value))
      throw new Error(`请检查${field.label}`);
    if (field.kind === "tristate" && !["", "yes", "no"].includes(value))
      throw new Error(`请检查${field.label}`);
  }
  if (Number(draft.start_sec) === start && Number(draft.end_sec) === end)
    return { ...draft };
  return {
    ...draft,
    start_sec: (first / sampleRate).toFixed(template.timePrecision),
    end_sec: (last / sampleRate).toFixed(template.timePrecision),
    duration_sec: ((last - first) / sampleRate).toFixed(template.timePrecision),
  };
}
export function clampSelection(
  a: number,
  b: number,
  duration: number,
): [number, number] {
  return [
    Math.max(0, Math.min(a, b, duration)),
    Math.max(0, Math.min(Math.max(a, b), duration)),
  ];
}
