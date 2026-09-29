import type { ComponentProps } from "react";
/** Native separator, following the shared shadcn-style source component convention. */
export function Separator({ className = "", ...props }: ComponentProps<"hr">) {
  return <hr className={`separator ${className}`} {...props} />;
}
