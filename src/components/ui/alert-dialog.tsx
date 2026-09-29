import * as Primitive from "@radix-ui/react-alert-dialog";
import type { ReactNode } from "react";
export function AlertDialog({
  open,
  onClose,
  title,
  description,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  footer: ReactNode;
}) {
  return (
    <Primitive.Root
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="dialog-overlay" />
        <Primitive.Content className="dialog">
          <div className="dialog-heading">
            <div>
              <Primitive.Title>{title}</Primitive.Title>
              <Primitive.Description>{description}</Primitive.Description>
            </div>
          </div>
          <div className="dialog-footer">{footer}</div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogAction = Primitive.Action;
