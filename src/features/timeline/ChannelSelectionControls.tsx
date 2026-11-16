import { Info } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Tooltip } from "../../components/ui/controls";
import { t } from "../../lib/i18n";

/** Rendered in the file heading; playback ticks never update the workbench. */
export function ChannelSelectionControls({ channels, annotationChannel, disabled, onSelectAll }: {
  channels: number[];
  annotationChannel: number;
  disabled: boolean;
  onSelectAll: () => void;
}) {
  const summary = channels.length ? channels.map(i => `CH${i + 1}`).join(", ") : t("全部通道");
  const hint = t("拖选跨通道；Shift 点击通道名扩展选择");
  return <div className="channel-actions" aria-label={t("通道选择")}>
    <Button size="small" variant="ghost" aria-label={t("选择全部通道")} disabled={disabled} onClick={onSelectAll}><span className="channel-all-full">{t("选择全部通道")}</span><span className="channel-all-compact">{t("全部")}</span></Button>
    <Tooltip content={summary}><span className="channel-summary" tabIndex={0}>{summary}</span></Tooltip>
    <span className="annotation-channel">{t("标注 CH{0}", [annotationChannel])}</span>
    <span className="channel-hint">{hint}</span>
    <Tooltip content={hint}><span className="channel-help" tabIndex={0} aria-label={hint}><Info size={14} /></span></Tooltip>
  </div>;
}
