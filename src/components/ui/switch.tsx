import { Button } from "./button";

export function Switch({ label, checked, onChange, showLabel, className = "" }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  showLabel?: boolean;
  className?: string;
}) {
  return <Button variant="ghost" role="switch" aria-label={label} aria-checked={checked}
    className={`ui-switch ${className}`} onClick={() => onChange(!checked)}>
    {showLabel && label}
    <span className="switch-track" aria-hidden="true" />
  </Button>;
}
