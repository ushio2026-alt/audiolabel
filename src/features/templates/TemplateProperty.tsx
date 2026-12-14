import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip } from "../../components/ui/controls";
import { t } from "../../lib/i18n";

/** Composite controls supply their own accessible names and may contain labels. */
export function TemplateProperty({ label, help, hint, stacked, composite, children }: {
  label: string;
  help?: string;
  hint?: string;
  stacked?: boolean;
  composite?: boolean;
  children: ReactNode;
}) {
  const Row = composite ? "div" : "label";
  return (
    <Row className="template-property" data-stacked={stacked || undefined}>
      <span className="template-property-caption">
        <span>{label}</span>
        {help && (
          <Tooltip content={help}>
            <span className="template-property-help" tabIndex={0} role="img"
              aria-label={t("{0}说明", [label])} onClick={event => event.preventDefault()}>
              <Info size={14} />
            </span>
          </Tooltip>
        )}
        {hint && <span className="template-property-hint">{hint}</span>}
      </span>
      {children}
    </Row>
  );
}
