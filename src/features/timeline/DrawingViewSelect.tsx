import { AudioWaveform, ChartNoAxesColumn, Rows2, ChevronDown } from "lucide-react";
import { Select } from "../../components/ui/controls";
import { t } from "../../lib/i18n";
import type { ViewMode } from "./AudioCanvas";

const views = [
  { value: "waveform", label: "波形", icon: AudioWaveform },
  { value: "spectrum", label: "频谱", icon: ChartNoAxesColumn },
  { value: "both", label: "多视图", icon: Rows2 },
] as const;

export function DrawingViewSelect({ value, onChange, compact = false }: {
  value: ViewMode;
  onChange: (value: ViewMode) => void;
  compact?: boolean;
}) {
  const active = views.find((view) => view.value === value)!;
  return <Select
    label={compact ? t("绘制视图：{0}", [t(active.label)]) : t("默认绘制视图")}
    value={value}
    onChange={(next) => onChange(next as ViewMode)}
    shortcutId={compact ? value : undefined}
    trigger={compact ? <><active.icon size={17} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" /></> : undefined}
    options={views.map((view) => ({ value: view.value, shortcutId: compact ? view.value : undefined, label: t(view.label), icon: <view.icon size={16} aria-hidden="true" /> }))}
  />;
}
