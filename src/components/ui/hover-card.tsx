import * as Primitive from "@radix-ui/react-hover-card";
import type { ReactNode } from "react";
export function HoverCard({
  children,
  content,
  container,
}: {
  children: ReactNode;
  content: ReactNode;
  container?: HTMLElement | null;
}) {
  return (
    <Primitive.Root openDelay={350} closeDelay={150}>
      <Primitive.Trigger asChild>{children}</Primitive.Trigger>
      <Primitive.Portal container={container}>
        <Primitive.Content
          className="hover-card"
          sideOffset={6}
          align="start"
          collisionPadding={12}
        >
          {content}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
