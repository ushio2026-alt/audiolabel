import { normalizeBinding } from "./shortcuts";
export function sequenceChords(bindings: string[]): ReadonlySet<string> {
  return new Set(
    bindings
      .filter((b) => b.includes(" "))
      .flatMap((b) => normalizeBinding(b)?.split(" ") ?? []),
  );
}
export function nativeAccelerator(
  binding: string,
  sequenceSteps: ReadonlySet<string> = new Set(),
) {
  const keys = binding.split("+");
  // AppKit matches printable menu equivalents by character. A lowercase
  // equivalent with the Shift mask can steal the unshifted shortcut.
  // Keep shifted physical keys and WebView scrolling keys in the web handler.
  if (
    !keys.some(key => key === "Control" || key === "Meta") ||
    keys.includes("Shift") ||
    keys.at(-1) === "Space" ||
    binding.includes(" ") ||
    sequenceSteps.has(normalizeBinding(binding) ?? "")
  )
    return undefined;
  return binding
    .split("+")
    .map((key) => (key === "Meta" ? "Cmd" : key === "Control" ? "Ctrl" : key))
    .join("+");
}
