import { t, useLocale } from "../../lib/i18n";
import { memo, useEffect, useState } from "react";
import { Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  IconButton,
  Panel,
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
  rows,
  timeDisplay = defaultTimeDisplay,
  template,
  selected,
  disabled,
  canAdd,
  onSelect,
  onEdit,
  onAdd,
  onDelete,
  onExport,
  onClose,
}: {
  rows: Row[];
  timeDisplay?: TimeDisplay;
  template: Template;
  selected: number | null;
  disabled: boolean;
  canAdd: boolean;
  onSelect: (i: number) => void;
  onEdit: (i: number) => void;
  onAdd: () => void;
  onDelete: () => void;
  onExport: () => void;
  onClose: () => void;
}) {
  useLocale();
  const clockText = (v: number) => formatTime(v, timeDisplay);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / 100));
  useEffect(() => {
    if (selected !== null) setPage(Math.floor(selected / 100));
  }, [selected]);
  useEffect(() => {
    setPage((p) => Math.min(p, pages - 1));
  }, [pages]);
  return (
    <Panel
      title={t("标注记录 · {0}", [rows.length])}
      className="annotations-panel"
      actions={
        <>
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
            {t("添加")}
          </IconButton>
          <IconButton
            label={t("删除选中标注")}
            size="small"
            disabled={disabled || selected === null}
            onClick={onDelete}
          >
            <Trash2 size={15} />
            {t("删除")}
          </IconButton>
          <IconButton
            shortcutId="export"
            label={t("导出当前文件标注 JSON")}
            disabled={disabled}
            onClick={onExport}
          >
            <Upload size={15} />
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
      <div className="table-scroll">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("# / 编辑")}</TableHead>
              <TableHead>{t("起点")}</TableHead>
              <TableHead>{t("终点")}</TableHead>
              <TableHead>{t("时长")}</TableHead>
              {template.fields.map((f) => (
                <TableHead key={f.key}>{t(f.label)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(page * 100, page * 100 + 100).map((row, i) => {
              const index = page * 100 + i;
              return (
                <TableRow
                  key={index}
                  data-selected={selected === index}
                  onClick={() => onSelect(index)}
                  onDoubleClick={() => onEdit(index)}
                >
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="small"
                      aria-label={t("定位标注 {0}", [index + 1])}
                      aria-pressed={selected === index}
                      disabled={disabled}
                      onClick={() => onSelect(index)}
                    >
                      {index + 1}
                    </Button>
                    <IconButton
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
                  {template.fields.map((field) => (
                    <TableCell key={field.key}>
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
            {t("框选声音片段后，点击“新增标注”。")}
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
  );
});

function displayField(field: Template["fields"][number], value: string) {
  const option = field.options?.find((o) => o.value === value);
  if (option) return t(option.label);
  if (["boolean", "tristate"].includes(field.kind))
    return value === "yes" ? t("是") : value === "no" ? t("否") : t("未标注");
  return value || "—";
}
