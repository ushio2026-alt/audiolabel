import { Info } from "lucide-react";
import { Button } from "../../components/ui/button";
import { useShortcut } from "../shortcuts/ShortcutContext";
import { ShortcutKeys } from "../../components/ui/kbd";
import { Tooltip } from "../../components/ui/controls";
import { t } from "../../lib/i18n";

/** Rendered in the file heading; playback ticks never update the workbench. */
export function ChannelSelectionControls({ channels, channelCount, annotationChannel, disabled, onSelectAll }: {
  channels: number[];
  channelCount: number;
  annotationChannel: number;
  disabled: boolean;
  onSelectAll: () => void;
}) {
  const binding = useShortcut("toggleAllChannels");
  const allSelected = channels.length === channelCount;
  const summary = allSelected ? t("全部通道") : channels.length ? channels.map(i => `CH${i + 1}`).join(", ") : t("未选择通道");
  const action = t(allSelected ? "取消全选" : "选择全部通道");
  const hint = t("点击通道名切换选择；拖选跨通道；Shift 点击添加连续通道");
  return <div className="channel-actions" aria-label={t("通道选择")}>
    <Tooltip content={<>{action}<ShortcutKeys binding={binding} /></>}><Button size="small" variant="ghost" aria-label={action} aria-pressed={allSelected} disabled={disabled} onClick={onSelectAll}><span className="channel-all-full">{action}</span><span className="channel-all-compact">{t(allSelected ? "取消全选" : "全选")}</span></Button></Tooltip>
    {!allSelected && <Tooltip content={summary}><span className="channel-summary" tabIndex={0}>{summary}</span></Tooltip>}
    <span className="annotation-channel">{t("标注 CH{0}", [annotationChannel])}</span>
    <Tooltip content={hint}><span className="channel-help" tabIndex={0} aria-label={hint}><Info size={14} /></span></Tooltip>
  </div>;
}
