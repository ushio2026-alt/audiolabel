import { Progress } from "../../components/ui/progress";
import { Spinner } from "../../components/ui/spinner";
import type { WorkspaceProgress } from "../session/workspace-session";
import { t } from "../../lib/i18n";

export function WorkspaceImportProgress({ progress, name }: { progress: WorkspaceProgress; name?: string }) {
  const labels = {
    scanning: "正在扫描目录…",
    indexing: "正在登记文件索引…",
    reading: "正在读取音频信息和标注…",
    preparing: "正在更新工作区…",
    opening: "正在打开工作区音频…",
  };
  const countable = (progress.phase === "indexing" || progress.phase === "reading") && progress.total !== null && progress.total > 0;
  const percent = countable ? Math.min(100, Math.floor(100 * progress.completed / progress.total!)) : null;
  return <>
    <Spinner />
    <div className="workspace-import-progress">
      <span>{t(labels[progress.phase])}</span>
      {name && <span className="workspace-import-name muted">{name}</span>}
      {countable && <Progress value={percent} aria-label={t(labels[progress.phase])} />}
      <span className="workspace-import-count muted">
        {progress.phase === "scanning"
          ? t("已检查 {0} 项，找到 {1} 个 WAV 文件", [progress.completed, progress.discovered])
          : countable
            ? t("{0}/{1} 个文件 · {2}%", [progress.completed, progress.total!, percent!])
            : t("已读取 {0} 个文件，正在准备工作区", [progress.discovered])}
      </span>
    </div>
  </>;
}
