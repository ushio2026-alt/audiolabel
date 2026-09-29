import {
  AlertDialog,
  AlertDialogCancel,
} from "../../components/ui/alert-dialog";
import { t, useLocale } from "../../lib/i18n";
import { Spinner } from "../../components/ui/spinner";
import { memo, useId, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  Input,
} from "../../components/ui/controls";
import { TemplateFields } from "../templates/TemplateFields";
import type { Template } from "../../lib/contracts";
import type { AnnotationSession, Draft } from "../session/annotation-session";
export const AnnotationDialog = memo(function AnnotationDialog({
  session,
  draft,
  template,
  fileName,
  duration,
  busy,
}: {
  session: AnnotationSession;
  draft: Draft;
  template: Template;
  fileName: string;
  duration: number;
  busy: boolean;
}) {
  useLocale();
  const prefix = useId();
  const [discard, setDiscard] = useState(false);
  const close = () => {
    if (busy) return;
    if (draft.changed) setDiscard(true);
    else session.cancelDraft();
  };
  return (
    <Dialog
      open
      className="annotation-dialog"
      frosted
      onClose={close}
      title={
        draft.index === null
          ? t("新增标注")
          : t("编辑标注 {0}", [draft.index + 1])
      }
      description={`${fileName} · ${t(template.name)}`}
      busy={busy}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          <Button disabled={busy} type="submit" form={`${prefix}-form`}>
            <Save size={15} />
            {busy && <Spinner />}
            {busy ? t("保存中…") : t("保存标注")}
          </Button>
        </>
      }
    >
      <form
        id={`${prefix}-form`}
        onSubmit={(e) => {
          e.preventDefault();
          void session.submit();
        }}
      >
        <div className="annotation-fields">
          <div className="form-grid">
            <label htmlFor={`${prefix}-start`}>
              {t("起点 / s")}
              <Input
                id={`${prefix}-start`}
                type="number"
                step="any"
                min={0}
                max={duration}
                required
                disabled={busy}
                value={Number.isFinite(draft.start) ? draft.start : ""}
                onChange={(e) =>
                  session.updateDraft({ start: e.target.valueAsNumber })
                }
              />
            </label>
            <label htmlFor={`${prefix}-end`}>
              {t("终点 / s")}
              <Input
                id={`${prefix}-end`}
                type="number"
                step="any"
                min={0}
                max={duration}
                required
                disabled={busy}
                value={Number.isFinite(draft.end) ? draft.end : ""}
                onChange={(e) =>
                  session.updateDraft({ end: e.target.valueAsNumber })
                }
              />
            </label>
          </div>
          <TemplateFields template={template} row={draft.row} disabled={busy} onChange={(field,value)=>session.updateDraft({field,value})}/>
        </div>
      </form>
      <AlertDialog
        open={discard}
        onClose={() => setDiscard(false)}
        title={t("放弃尚未保存的修改？")}
        description={t("取消可继续编辑，放弃后无法恢复草稿。")}
        footer={
          <>
            <AlertDialogCancel asChild>
              <Button variant="outline">{t("继续编辑")}</Button>
            </AlertDialogCancel>
            <Button variant="destructive" onClick={() => session.cancelDraft()}>
              {t("放弃修改")}
            </Button>
          </>
        }
      />
    </Dialog>
  );
});
