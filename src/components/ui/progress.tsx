import * as Primitive from "@radix-ui/react-progress";
import type { ComponentProps } from "react";
export function Progress({
  value = 0,
  max = 100,
  className = "",
  ...props
}: ComponentProps<typeof Primitive.Root>) {
  const limit = max > 0 && Number.isFinite(max) ? max : 100;
  const current =
    value === null
      ? null
      : Math.max(0, Math.min(limit, Number.isFinite(value) ? value : 0));
  return (
    <Primitive.Root
      className={`ui-progress ${className}`}
      max={limit}
      value={current}
      {...props}
    >
      <Primitive.Indicator
        className="ui-progress-indicator"
        style={{
          transform: `translateX(-${current === null ? 100 : 100 - (current / limit) * 100}%)`,
        }}
      />
    </Primitive.Root>
  );
}
