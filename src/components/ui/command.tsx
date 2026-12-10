import { Command as CommandPrimitive } from "cmdk";
import { Search } from "lucide-react";
import type { ComponentProps } from "react";
import { useTextScroll } from "./use-text-scroll";
// shadcn Command composition, styled by the same local ui tokens as Radix controls.
export function Command(props: ComponentProps<typeof CommandPrimitive>) {
  return <CommandPrimitive className="command" {...props} />;
}
export function CommandInput(
  { ref, ...props }: ComponentProps<typeof CommandPrimitive.Input>,
) {
  const input = useTextScroll(ref);
  return (
    <div className="command-input-wrap">
      <Search size={18} />
      <CommandPrimitive.Input ref={input} className="command-input" {...props} />
      <kbd>Esc</kbd>
    </div>
  );
}
export const CommandList = CommandPrimitive.List;
export const CommandEmpty = CommandPrimitive.Empty;
export const CommandGroup = CommandPrimitive.Group;
export const CommandItem = CommandPrimitive.Item;
export const CommandSeparator = CommandPrimitive.Separator;
