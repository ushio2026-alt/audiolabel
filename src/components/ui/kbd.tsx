import { Fragment, type ComponentProps } from "react";
import { bindingParts } from "../../features/shortcuts/shortcuts";
export function Kbd({ className = "", ...props }: ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={`kbd ${className}`} {...props} />;
}
export function KbdGroup({ className = "", ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="kbd-group"
      className={`kbd-group ${className}`}
      {...props}
    />
  );
}
export function ShortcutKeys({ binding = "" }: { binding?: string }) {
  return binding ? (
    <KbdGroup>
      {binding.split(" ").map((chord, step) => (
        <Fragment key={step}>
          {step > 0 && <span aria-hidden="true">→</span>}
          {bindingParts(chord).map((key, index) => (
            <Kbd key={index}>{key}</Kbd>
          ))}
        </Fragment>
      ))}
    </KbdGroup>
  ) : null;
}
