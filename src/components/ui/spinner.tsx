import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
export function Spinner({
  className = "",
  ...props
}: ComponentProps<typeof LoaderCircle>) {
  return (
    <LoaderCircle
      aria-hidden="true"
      className={`spinner ${className}`}
      size={16}
      {...props}
    />
  );
}
