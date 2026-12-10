import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/controls";
import { Spinner } from "../../components/ui/spinner";
import type { DesktopClient, LabelFilePreview } from "../../lib/contracts";
import { client, errorText } from "../../lib/desktop";
import { t, useLocale } from "../../lib/i18n";

export function AnnotationFilePreview({
  fileId,
  onClose,
  read = client.previewLabels,
}: {
  fileId: string;
  onClose: () => void;
  read?: DesktopClient["previewLabels"];
}) {
  useLocale();
  const [view, setView] = useState<"source" | "table">("source");
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { fileId: string; status: "loading" }
    | { fileId: string; status: "ready"; value: LabelFilePreview }
    | { fileId: string; status: "error"; message: string }
  >({ fileId, status: "loading" });
  useEffect(() => {
    let disposed = false;
    setPage(0);
    setState({ fileId, status: "loading" });
    void read(fileId).then(
      (value) => {
        if (!disposed) setState({ fileId, status: "ready", value });
      },
      (error: unknown) => {
        if (!disposed)
          setState({ fileId, status: "error", message: errorText(error) });
      },
    );
    return () => {
      disposed = true;
    };
  }, [fileId, read, attempt]);
  const current =
    state.fileId === fileId ? state : { status: "loading" as const };
  return (
    <Dialog
      open
      wide
      className="annotation-file-preview"
      title={t("标注文件预览")}
      description={t("磁盘中已保存的原始内容，不包含未保存的编辑。")}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="outline"
            disabled={current.status === "loading"}
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RotateCw size={14} />
            {t("重新读取")}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t("关闭")}
          </Button>
        </>
      }
    >
      {current.status === "loading" && (
        <p role="status"><Spinner /> {t("正在读取标注文件…")}</p>
      )}
      {current.status === "error" && (
        <p role="alert" className="annotation-preview-error">{t(current.message)}</p>
      )}
      {current.status === "ready" && (
        <>
          <p className="annotation-preview-path">{current.value.path}</p>
          {!current.value.exists ? (
            <p role="status">{t("标注文件尚不存在。")}</p>
          ) : current.value.content === "" ? (
            <p role="status">{t("标注文件为空。")}</p>
          ) : (
            <>
            {current.value.table && <div className="preview-view" role="group" aria-label={t("预览方式")}>
              <Button size="small" variant="outline" aria-pressed={view === "source"} onClick={() => setView("source")}>{t("原文")}</Button>
              <Button size="small" variant="outline" aria-pressed={view === "table"} onClick={() => setView("table")}>{t("表格")}</Button>
            </div>}
            {view === "table" && current.value.table ? <>
              <div className="preview-table-scroll" tabIndex={0}><table aria-label={t("标注表格预览")}>
                <thead><tr>{current.value.table.headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
                <tbody>{current.value.table.rows.slice(page * 50, (page + 1) * 50).map((row, i) => <tr key={i}>{row.map((value, col) => <td key={col}>{value}</td>)}</tr>)}</tbody>
              </table></div>
              {current.value.table.rows.length > 50 && <div className="preview-view">
                <Button size="small" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</Button>
                <span>{page + 1} / {Math.ceil(current.value.table.rows.length / 50)}</span>
                <Button size="small" variant="outline" disabled={(page + 1) * 50 >= current.value.table.rows.length} onClick={() => setPage(page + 1)}>{t("下一页")}</Button>
              </div>}
            </> : <pre className="annotation-preview-source" tabIndex={0}
              aria-label={t("标注文件原文")}>
              {current.value.content}
            </pre>}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}
