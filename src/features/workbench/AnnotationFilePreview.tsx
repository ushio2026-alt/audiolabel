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
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { fileId: string; status: "loading" }
    | { fileId: string; status: "ready"; value: LabelFilePreview }
    | { fileId: string; status: "error"; message: string }
  >({ fileId, status: "loading" });
  useEffect(() => {
    let disposed = false;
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
            <pre className="annotation-preview-source" tabIndex={0}
              aria-label={t("标注文件原文")}>
              {current.value.content}
            </pre>
          )}
        </>
      )}
    </Dialog>
  );
}
