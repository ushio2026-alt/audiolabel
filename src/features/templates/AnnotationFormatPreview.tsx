import { useEffect, useState } from "react";
import { ChevronRight, Maximize2 } from "lucide-react";
import { Dialog, IconButton } from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "../../components/ui/collapsible";
import type { AnnotationFormat, DesktopClient, Row, Template } from "../../lib/contracts";
import { errorText } from "../../lib/desktop";
import { useNotice } from "../notifications/notifications";
import { t } from "../../lib/i18n";
import { parseTemplate, templateHeaders } from "./template-model";

/** Browser demo serializer; desktop previews share the Rust file writer. */
export function previewFormat(template: Template, format: AnnotationFormat, values: Row) {
  const fields = templateHeaders(parseTemplate(template));
  const row = Object.fromEntries(fields.map(f => [f, values[f] ?? ""]));
  if (Object.values(row).join("").length > 65536) throw new Error("预览内容超过 64 KiB");
  if (format === "json") return JSON.stringify({ schemaVersion: 1, fields, rows: [row] }, null, 2) + "\n";
  const delimiter = format === "csv" ? "," : "\t";
  const escape = (value: string) => /[\r\n"]/.test(value) || value.includes(delimiter) ? `"${value.replaceAll('"', '""')}"` : value;
  return [fields, fields.map(f => row[f])].map(cells => cells.map(escape).join(delimiter)).join("\n") + "\n";
}
export function AnnotationFormatPreview({ template, row, format, client, standalone = false }: { standalone?: boolean; template: Template; row: Row; format: AnnotationFormat; client: DesktopClient }) {
  const [large, setLarge] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ content: "", error: "", loading: true });
  useEffect(() => {
    if (!standalone && !open && !large) return;
    let stale = false;
    setState({ content: "", error: "", loading: true });
    const timer = setTimeout(() => {
      const values = { ...row, start_sec: "0.000", end_sec: "1.000", duration_sec: "1.000" };
      void Promise.resolve().then(() => client.previewAnnotationFormat?.(template, format, values) ?? previewFormat(template, format, values)).then(
        content => { if (!stale) setState({ content, error: "", loading: false }); },
        error => { if (!stale) setState({ content: "", error: errorText(error), loading: false }); },
      );
    }, 150);
    return () => { stale = true; clearTimeout(timer); };
  }, [template, row, format, client, open, large, standalone]);
  useNotice(state.error, "error", "template-format-preview");
  const content = state.loading ? <p role="status">{t("正在生成预览…")}</p> : state.error ? null : <pre data-dialog-autofocus className="annotation-preview-source" tabIndex={0} aria-label={t("标注文件格式预览内容")}>{state.content}</pre>;
  return <Collapsible open={standalone || open} onOpenChange={setOpen} asChild><section className="template-format-preview" aria-label={t("标注文件格式预览")}>
    <header><h3>{standalone ? format.toUpperCase() : <CollapsibleTrigger asChild><Button variant="ghost" className="template-format-toggle"><ChevronRight size={14} /><span>{t("标注文件格式预览")} · {format.toUpperCase()}</span></Button></CollapsibleTrigger>}</h3><IconButton label={t("放大格式预览")} onClick={() => setLarge(true)}><Maximize2 size={16} /></IconButton></header>
    <CollapsibleContent className="template-format-body">
    <p className="muted">{t("使用设置中的文件格式；时间为示例，字段值来自填写预览。")}</p>
    {content}
    </CollapsibleContent>
    <Dialog open={large} onClose={() => setLarge(false)} title={t("标注文件格式预览")} description={t("预览不会创建或修改标注文件。") + ` · ${format.toUpperCase()}`} wide className="annotation-file-preview template-format-expanded">{content}</Dialog>
  </section></Collapsible>;
}
