import { normalizeBinding } from "./shortcuts";
/** Only installed native bindings suppress the web dispatcher during async menu updates. */
let installed = new Set<string>();
export function replaceNativeAccelerators(bindings: string[]) {
  installed = new Set(
    bindings
      .map(normalizeBinding)
      .filter((v): v is string => !!v && !v.includes(" ")),
  );
}
export function handledNatively(binding: string) {
  return installed.has(binding);
}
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
  if (
    binding.includes(" ") ||
    sequenceSteps.has(normalizeBinding(binding) ?? "")
  )
    return undefined;
  return binding
    .split("+")
    .map((key) => (key === "Meta" ? "Cmd" : key === "Control" ? "Ctrl" : key))
    .join("+");
}
