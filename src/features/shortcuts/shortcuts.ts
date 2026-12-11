import type { QuickAnnotation } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import defaults from "@platform-shortcuts";
import { actions, type ActionId } from "./actions";
export const nativeShortcuts = defaults.native;
export type Bindings = Record<ActionId, string> & Partial<Record<`quick:${string}`, string>>;
export const defaultBindings: Bindings = defaults.bindings;
export function resolveBindings(overrides: Partial<Bindings> = {}): Bindings {
  return { ...defaultBindings, ...overrides };
}
const modifiers = ["Control", "Alt", "Shift", "Meta"];
const keyPattern =
  /^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|Comma|Period|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote)$/;
function normalizeChord(value: string): string | null {
  if (!value) return "";
  const parts = value.split("+"),
    key = parts.pop()!;
  if (
    !keyPattern.test(key) ||
    parts.some((p) => !modifiers.includes(p)) ||
    new Set(parts).size !== parts.length
  )
    return null;
  return [...modifiers.filter((m) => parts.includes(m)), key].join("+");
}
export const MAX_SEQUENCE_STEPS = 4;
export function normalizeBinding(value: string): string | null {
  if (!value) return "";
  const steps = value.split(" ");
  if (steps.length > MAX_SEQUENCE_STEPS || steps.some((s) => !s)) return null;
  const normalized = steps.map(normalizeChord);
  return normalized.some((s) => !s) ? null : normalized.join(" ");
}
export function bindingConflict(a: string, b: string) {
  return a === b || a.startsWith(b + " ") || b.startsWith(a + " ");
}
export function captureBinding(
  e: Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  > & Partial<Pick<KeyboardEvent, "key">>,
): string | null {
  return normalizeBinding(
    [
      e.ctrlKey && "Control",
      e.altKey && "Alt",
      e.shiftKey && "Shift",
      e.metaKey && "Meta",
      e.code === "Backspace" && e.key === "Delete" ? "Delete" : e.code,
    ]
      .filter(Boolean)
      .join("+"),
  );
}
export function shortcutError(overrides: Partial<Bindings>, presets: QuickAnnotation[] = []): string | null {
  if (new TextEncoder().encode(JSON.stringify(presets)).length > 1024 * 1024) return t("快捷标注配置超过 1 MiB");
  const ids = new Set<string>();
  for (const preset of presets) {
    if (!preset.name.trim() || ids.has(preset.id)) return t("快捷标注 ID 不能重复，名称不能为空");
    if (Object.keys(preset.values).some((key) => ["start_sec", "end_sec", "duration_sec"].includes(key))) return t("快捷标注不能预设时间列");
    ids.add(preset.id);
  }
  const seen = new Map<string, string>();
  const bindings = resolveBindings(overrides);
  for (const a of [...actions.map((a) => ({ label: a.label, binding: bindings[a.id] })), ...presets.map((p) => ({ label: p.name, binding: p.binding }))]) {
    const key = normalizeBinding(a.binding);
    if (key === null) return t("无效快捷键：{0}", [t(a.label)]);
    if (!key) continue;
    if (
      defaults.reserved.some((r) =>
        key.split(" ").includes(normalizeBinding(r)!),
      )
    )
      return t("系统保留快捷键：{0}", [t(a.label)]);
    const collision = [...seen].find(([other]) => bindingConflict(other, key));
    if (collision)
      return t("快捷键冲突：{0} / {1}", [t(collision[1]), t(a.label)]);
    seen.set(key, a.label);
  }
  return null;
}
export function bindingParts(binding: string): string[] {
  const names: Record<string, string> = {
    ...defaults.modifierLabels,
    ...(defaults.modifierLabels.Meta === "⌘" ? { Backspace: "⌫ Backspace", Delete: "⌦ Delete" } : {}),
    Space: "Space",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "−",
    Equal: "=",
    Backquote: "`",
    Escape: "Esc",
  };
  return binding
    ? binding
        .split(" ")
        .flatMap((chord, index) => [
          ...(index ? ["→"] : []),
          ...chord
            .split("+")
            .map((s) => names[s] ?? s.replace(/^Key|^Digit/, "")),
        ])
    : [];
}
