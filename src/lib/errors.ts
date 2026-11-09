/** Normalize thrown values before they enter UI state. Never stringify opaque objects.
 * Follow only error-message containers, bounded to 32 values / 6 levels for malformed cycles. */
export function errorText(error: unknown): string {
  const seen = new Set<object>();
  let remaining = 32;
  function message(value: unknown, depth: number): string | undefined {
    if (depth > 6 || remaining-- <= 0) return;
    if (typeof value === "string") return value.trim() ? value : undefined;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      const parts = value.slice(0, 8).map(item => message(item, depth + 1)).filter(Boolean);
      return parts.length ? parts.join("；") : undefined;
    }
    for (const key of ["message", "error", "cause"] as const) {
      try {
        if (key in value) {
          const result = message(Reflect.get(value, key), depth + 1);
          if (result) return result;
        }
      } catch { /* An inaccessible property is not usable display text. */ }
    }
  }
  return message(error, 0) ?? "操作失败，未提供详细错误信息";
}
