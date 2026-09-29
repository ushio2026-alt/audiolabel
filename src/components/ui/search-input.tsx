import { Search } from "lucide-react";
import type { ComponentProps } from "react";
import { Input } from "./controls";
export function SearchInput(props: ComponentProps<typeof Input>) {
  return (
    <div className="search-input">
      <Search size={14} aria-hidden="true" />
      <Input type="search" {...props} />
    </div>
  );
}
