import * as Primitive from "@radix-ui/react-alert-dialog";
import { useRef, type ReactNode } from "react";
export function AlertDialog({
  open,
  onClose,
  title,
  description,
  footer,
  children,
  wide = false,
  busy = false,
  className = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  footer: ReactNode;
  children?: ReactNode;
  wide?: boolean;
  busy?: boolean;
  className?: string;
}) {
  const content = useRef<HTMLDivElement>(null);
  return (
    <Primitive.Root
      open={open}
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="dialog-overlay" />
        <Primitive.Content ref={content} className={`dialog ${wide ? "dialog-wide" : ""} ${className}`} onOpenAutoFocus={e => {
          // A loading dialog has a disabled Cancel; keep initial focus inside it.
          if (busy) { e.preventDefault(); content.current?.focus(); }
        }} onEscapeKeyDown={e => { if (busy) e.preventDefault(); }}>
          <div className="dialog-heading">
            <div>
              <Primitive.Title>{title}</Primitive.Title>
              <Primitive.Description>{description}</Primitive.Description>
            </div>
          </div>
          {children && <div className="dialog-body">{children}</div>}
          <div className="dialog-footer">{footer}</div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogAction = Primitive.Action;
