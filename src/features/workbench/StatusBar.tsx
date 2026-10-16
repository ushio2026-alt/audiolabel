import { useSelectionPreview } from "../timeline/selection-preview";
import { useViewport } from "../timeline/viewport-state";
import { t } from "../../lib/i18n";
import { SelectionPanel } from "../timeline/SelectionPanel";
import { Spinner } from "../../components/ui/spinner";
import { Tooltip } from "../../components/ui/controls";
import { FileAudio2, CircleCheck, CircleAlert, Tags, Volume2 } from "lucide-react";
import { usePlaybackView } from "../timeline/playback-view";
import type { TimeDisplay } from "../timeline/display-model";
import type { Range } from "../timeline/model";
import { native } from "../../lib/desktop";
export function StatusBar({
  onSelection,
  disabled,
  name,
  count,
  selection,
  action,
  phase,
  dirty,
  timeDisplay,
}: {
  onSelection: (v: Range) => void;
  disabled: boolean;
  name?: string;
  count: number;
  selection: Range;
  action: string;
  phase: string;
  dirty: boolean;
  timeDisplay: TimeDisplay;
}) {
  const preview = useSelectionPreview();
  const view = useViewport();
  const playback = usePlaybackView();
  const fileName = name ?? t("未打开文件");
  const extensionAt = fileName.lastIndexOf(".");
  const suffixAt = extensionAt > 0
    ? Math.min(extensionAt, Math.max(0, fileName.length - 12))
    : fileName.length;
  return (
    <footer className="statusbar" aria-label={t("工作台状态")}>
      <span className="feedback-text" data-tone={dirty && phase !== "loading" && phase !== "saving" ? "warning" : undefined}>
        {phase === "loading" || phase === "saving" ? (
          <Spinner size={13} />
        ) : dirty ? (
          <CircleAlert size={13} />
        ) : (
          <CircleCheck size={13} />
        )}
        {phase === "saving"
          ? t("保存中")
          : phase === "loading"
            ? t("加载中")
            : dirty
              ? t("未保存")
              : t(action)}
      </span>
      <Tooltip content={fileName}>
        <span className="status-file" aria-label={fileName} tabIndex={0}>
          <FileAudio2 size={13} aria-hidden="true" />
          <span className="status-file-name" aria-hidden="true">
            <span className="status-file-prefix">{fileName.slice(0, suffixAt)}</span>
            <span className="status-file-suffix">{fileName.slice(suffixAt)}</span>
          </span>
        </span>
      </Tooltip>
      <span>
        <Tags size={12} />
        {count} {t("条标注")}
      </span>
      <span className="playback-summary">
        <Volume2 size={12} />
        {playback.playing ? t("播放中") : t("已暂停 / 停止")} · {playback.speed}
        ×{playback.muted ? t(" · 静音") : ""}
        {!native ? t(" · 演示") : ""}
      </span>
      <SelectionPanel
        selection={preview ?? selection}
        view={name ? view : [0, 0]}
        onSelection={onSelection}
        disabled={disabled}
        timeDisplay={timeDisplay}
      />
    </footer>
  );
}
