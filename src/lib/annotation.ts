import { fieldError } from "../features/templates/template-model";
import type { AppConfig, Row, Template } from "./contracts";

export function defaults(template: Template): Row {
  return Object.fromEntries(
    template.fields.map((field) => [field.key, field.default]),
  );
}
export function savedTimePrecision(
  mode: NonNullable<AppConfig["annotation"]>["timePrecision"],
  sampleRate: number,
) {
  return mode === "samples"
    ? Math.max(3, Math.ceil(Math.log10(2 * sampleRate)))
    : 3;
}
export function makeRow(
  template: Template,
  draft: Row,
  start: number,
  end: number,
  duration: number,
  sampleRate: number,
  precisionMode: NonNullable<
    AppConfig["annotation"]
  >["timePrecision"] = "milliseconds",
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
    const error = fieldError(field, value);
    if (error) throw new Error(error);
  }
  if (Number(draft.start_sec) === start && Number(draft.end_sec) === end)
    return { ...draft };
  const precision = savedTimePrecision(precisionMode, sampleRate);
  const units = 10 ** precision;
  const minimum = Math.ceil((template.minimumDurationMs * units) / 1000 - 1e-9);
  // Round in integer ticks, keep the end inside the file, and retain the minimum
  // duration at a fractional last millisecond by moving the start back if needed.
  const endTick = Math.min(
    Math.round((last / sampleRate) * units),
    Math.floor(duration * units + 1e-7),
  );
  const startTick = Math.max(
    0,
    Math.min(Math.round((first / sampleRate) * units), endTick - minimum),
  );
  if (endTick - startTick < minimum)
    throw new Error("当前保存精度无法保留有效选区，请使用采样点精度");
  return {
    ...draft,
    start_sec: (startTick / units).toFixed(precision),
    end_sec: (endTick / units).toFixed(precision),
    duration_sec: ((endTick - startTick) / units).toFixed(precision),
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
