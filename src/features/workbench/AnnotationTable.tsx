import { orderedFields, templateCaption, displayField as displayTemplateField } from "../templates/template-model";
import {
  matchesStatistics,
  type Condition,
} from "../statistics/statistics-session";
import { t, useLocale } from "../../lib/i18n";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Eye, FileText, Pencil, Plus, Trash2, X } from "lucide-react";
import { AnnotationFilePreview } from "./AnnotationFilePreview";
import { Button } from "../../components/ui/button";
import {
  IconButton,
  Panel,
  Tooltip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/controls";
import type { Row, Template } from "../../lib/contracts";
import {
  formatTime,
  defaultTimeDisplay,
  type TimeDisplay,
} from "../timeline/display-model";
export const AnnotationTable = memo(function AnnotationTable({
  fileId,
  onPreview,
  onChooseTemplate,
  rows,
  statisticsConditions,
  timeDisplay = defaultTimeDisplay,
  template,
  selected,
  navigationVersion = 0,
  disabled,
  canAdd,
  onSelect,
  onEdit,
  onAdd,
  onDelete,
  onClose,
}: {
  fileId?: string;
  onPreview?: () => void;
  onChooseTemplate?: () => void;
  rows: Row[];
  statisticsConditions?: Condition[];
  timeDisplay?: TimeDisplay;
  template: Template;
  selected: number | null;
  navigationVersion?: number;
  disabled: boolean;
  canAdd: boolean;
  onSelect: (i: number) => void;
  onEdit: (i: number) => void;
  onAdd: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  useLocale();
  const matchFields = useMemo(
    () => new Set(statisticsConditions?.map((c) => c.field)),
    [statisticsConditions],
  );
  // A historical grouping column may no longer exist in the current template.
  const fields = useMemo(
    () => [
      ...orderedFields(template),
      ...[...matchFields]
        .filter((key) => !template.fields.some((f) => f.key === key))
        .map((key) => ({
          key,
          label: key,
          kind: "text" as const,
          required: false,
          default: "",
        })),
    ],
    [template, matchFields],
  );
  const appliedTemplate = t("已应用模板 {0}", [templateCaption(template)]);
  const clockText = (v: number) => formatTime(v, timeDisplay);
  const [page, setPage] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const pages = Math.max(1, Math.ceil(rows.length / 100));
  const viewport = useRef<HTMLDivElement>(null);
  const selectedRow = useRef<HTMLTableRowElement>(null);
  useLayoutEffect(() => {
    if (selected !== null) setPage(Math.floor(selected / 100));
  }, [fileId, selected, navigationVersion]);
  useLayoutEffect(() => {
    const scroller = viewport.current;
    const row = selectedRow.current;
    if (!scroller || !row || !scroller.clientHeight) return;
    const top = scroller.getBoundingClientRect().top + scroller.clientTop;
    const headerHeight = row.closest("table")?.tHead?.getBoundingClientRect().height ?? 0;
    const bounds = row.getBoundingClientRect();
    const visibleTop = top + headerHeight;
    const visibleBottom = top + scroller.clientHeight;
    if (bounds.top < visibleTop || bounds.height > visibleBottom - visibleTop) {
      scroller.scrollTop += bounds.top - visibleTop;
    } else if (bounds.bottom > visibleBottom) {
      scroller.scrollTop += bounds.bottom - visibleBottom;
    }
  }, [fileId, page, selected, navigationVersion]);
  useEffect(() => {
    setPage((p) => Math.min(p, pages - 1));
  }, [pages]);
  return (
    <>
      <Panel
        title={t("标注记录 · {0}", [rows.length])}
        className="annotations-panel"
        actions={
          <>
            {onChooseTemplate ? (
              <IconButton className="annotation-template-choose" size="small" label={t("选择标注模板")}
                shortcutId="templates" onClick={onChooseTemplate}>
                <FileText size={16} />
                <span>{t("选择模板")}</span>
              </IconButton>
            ) : (
              <Tooltip content={appliedTemplate}>
                <span className="annotation-template-info" role="group" tabIndex={0} aria-label={appliedTemplate}>
                  <FileText size={15} aria-hidden="true" />
                  <span className="annotation-template-name">{template.name}</span>
                  <span className="annotation-template-revision">r{template.revision ?? 1}</span>
                </span>
              </Tooltip>
            )}
            <IconButton
              label={t("编辑选中标注")}
              disabled={disabled || selected === null}
              onClick={() => selected !== null && onEdit(selected)}
            >
              <Pencil size={15} />
            </IconButton>
            <IconButton
              size="small"
              label={t("新增标注")}
              disabled={disabled || !canAdd}
              onClick={onAdd}
            >
              <Plus size={15} />
              <span className="annotation-action-text">{t("添加")}</span>
            </IconButton>
            <IconButton
              label={t("删除选中标注")}
              size="small"
              disabled={disabled || selected === null}
              onClick={onDelete}
            >
              <Trash2 size={15} />
              <span className="annotation-action-text">{t("删除")}</span>
            </IconButton>
            <IconButton
              label={t("预览标注文件")}
              shortcutId="previewLabels"
              size="small"
              disabled={!fileId}
              onClick={onPreview ?? (() => setPreviewOpen(true))}
            >
              <Eye size={15} />
              <span className="annotation-action-text">{t("预览")}</span>
            </IconButton>
            <IconButton
              shortcutId="bottom"
              label={t("关闭标注表")}
              onClick={onClose}
            >
              <X size={16} />
            </IconButton>
          </>
        }
      >
        <div className="table-scroll" ref={viewport}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("# / 编辑")}</TableHead>
                <TableHead>{t("起点")}</TableHead>
                <TableHead>{t("终点")}</TableHead>
                <TableHead>{t("时长")}</TableHead>
                {fields.map((f) => (
                  <TableHead
                    key={f.key}
                    data-statistics-field={matchFields.has(f.key) || undefined}
                    aria-description={
                      matchFields.has(f.key) ? t("统计匹配字段") : undefined
                    }
                  >
                    {t(f.label)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(page * 100, page * 100 + 100).map((row, i) => {
                const index = page * 100 + i;
                const matches =
                  !!statisticsConditions?.length &&
                  matchesStatistics(row, statisticsConditions);
                return (
                  <TableRow
                    key={index}
                    ref={selected === index ? selectedRow : undefined}
                    data-selected={selected === index}
                    onClick={e => { if (!disabled && e.detail < 2) onSelect(index); }}
                    onDoubleClick={() => { if (!disabled) onEdit(index); }}
                  >
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="small"
                        aria-label={t("定位标注 {0}", [index + 1])}
                        aria-pressed={selected === index}
                        disabled={disabled}
                        onClick={e => { e.stopPropagation(); if (e.detail < 2) onSelect(index); }}
                      >
                        {index + 1}
                      </Button>
                      <IconButton
                        shortcutId={selected === index ? "edit" : undefined}
                        label={t("编辑标注 {0}", [index + 1])}
                        disabled={disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onEdit(index);
                        }}
                      >
                        <Pencil size={14} />
                      </IconButton>
                    </TableCell>
                    <TableCell>{clockText(Number(row.start_sec))}</TableCell>
                    <TableCell>{clockText(Number(row.end_sec))}</TableCell>
                    <TableCell>{clockText(Number(row.duration_sec))}</TableCell>
                    {fields.map((field) => (
                      <TableCell
                        key={field.key}
                        data-statistics-match={
                          (matches && matchFields.has(field.key)) || undefined
                        }
                      >
                        <span className="cell-value">
                          {displayField(field, row[field.key])}
                        </span>
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {!rows.length && (
            <div className="empty-state compact">
              {onChooseTemplate ? t("请先为当前工作区选择标注模板") : t("框选声音片段后，点击“新增标注”。")}
            </div>
          )}
        </div>
        {pages > 1 && (
          <div className="pagination">
            <Button
              variant="ghost"
              size="small"
              disabled={!page}
              onClick={() => setPage((p) => p - 1)}
            >
              {t("上一页")}
            </Button>
            <span>
              {page + 1} / {pages}
            </span>
            <Button
              variant="ghost"
              size="small"
              disabled={page >= pages - 1}
              onClick={() => setPage((p) => p + 1)}
            >
              {t("下一页")}
            </Button>
          </div>
        )}
      </Panel>
      {previewOpen && fileId && (
        <AnnotationFilePreview
          key={fileId}
          fileId={fileId}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </>
  );
});

function displayField(field: Template["fields"][number], value: string) {
  const option = field.options?.find((o) => o.value === value);
  if (option) return t(option.label);
  if (["boolean", "tristate"].includes(field.kind))
    return value === "yes" ? t("是") : value === "no" ? t("否") : t("未标注");
  return displayTemplateField(field, value) || "—";
}
