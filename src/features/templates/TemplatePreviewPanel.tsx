import { useState } from "react";
import { Maximize2, RotateCcw, Save } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, IconButton } from "../../components/ui/controls";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/ui/tabs";
import type { AnnotationFormat, DesktopClient, Row, Template } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { AnnotationForm } from "./AnnotationForm";
import { AnnotationFormatPreview } from "./AnnotationFormatPreview";

export function TemplatePreviewPanel({ template, row, onChange, onReset, field, group, fileName, format, client, expanded, onExpandedChange }: {
  template: Template; row: Row; onChange: (key: string, value: string) => void; onReset: () => void;
  field?: string; group?: string; fileName?: string; format: AnnotationFormat; client: DesktopClient;
  expanded: boolean; onExpandedChange: (expanded: boolean) => void;
}) {
  const [page, setPage] = useState("form");
  const form = (large: boolean) => <Dialog open inlinePreview={!large} className="annotation-dialog"
    onClose={() => onExpandedChange(false)} title={t("新增标注")}
    description={`${fileName || t("示例音频.wav")} · ${template.name} · r${template.revision ?? 1}`}
    footer={<><Button variant="outline" disabled>{t("取消")}</Button><Button disabled><Save size={15} />{t("保存标注")}</Button></>}>
    <AnnotationForm template={template} row={row} start={0} end={1} duration={1}
      selectedField={group ? undefined : field} selectedGroup={group} onChange={onChange} />
  </Dialog>;
  return <div className="template-preview-column">
    <Tabs className="tabs" value={page} onValueChange={setPage}>
      <div className="template-preview-toolbar">
        <TabsList className="tab-list" aria-label={t("模板预览")}>
          <TabsTrigger className="tab-trigger" value="form">{t("填写预览")}</TabsTrigger>
          <TabsTrigger className="tab-trigger" value="file">{t("文件格式")}</TabsTrigger>
        </TabsList>
        {page === "form" && <div className="template-preview-actions">
          <IconButton label={t("恢复默认试填值")} onClick={onReset}><RotateCcw size={14} /></IconButton>
          <IconButton label={t("放大填写预览")} onClick={() => onExpandedChange(true)}><Maximize2 size={15} /></IconButton>
        </div>}
      </div>
      <TabsContent className="tab-content" value="form"><div className="template-editor-preview">
        <div className="template-live-preview">{form(false)}</div>
      </div></TabsContent>
      <TabsContent className="tab-content" value="file"><AnnotationFormatPreview standalone template={template} row={row} format={format} client={client} /></TabsContent>
    </Tabs>
    {expanded && form(true)}
  </div>;
}
