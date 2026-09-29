import { KeyboardActions } from "../shortcuts/ShortcutContext";
import { useFieldDrag } from "./use-field-drag";
import { t, useLocale } from "../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  GripVertical,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  Checkbox,
  Dialog,
  IconButton,
  Input,
  Select,
  Textarea,
} from "../../components/ui/controls";
import {
  AlertDialog,
  AlertDialogCancel,
} from "../../components/ui/alert-dialog";
import type {
  DesktopClient,
  Field,
  Row,
  Template,
  TemplateRef,
  Widget,
} from "../../lib/contracts";
import { defaults } from "../../lib/annotation";
import {
  fieldSuggestions,
  removeTemplateGroup,
  defaultWidget,
  groups,
  parseTemplate,
  templateChanges,
  templateKey,
  templateRef,
  widgets,
} from "./template-model";
import { TemplateFields } from "./TemplateFields";
import { GroupLayoutEditor } from "./GroupLayoutEditor";
import { errorText } from "../../lib/desktop";
import { exportTemplate } from "./template-files";
const kindNames: Record<Field["kind"], string> = {
  text: "文本",
  select: "单选",
  multiselect: "多选",
  boolean: "是 / 否",
  tristate: "是 / 否（兼容空值）",
};
const widgetNames: Record<Widget, string> = {
  input: "输入框",
  textarea: "多行文本",
  combobox: "可搜索组合框",
  select: "下拉框",
  radio: "单选按钮组",
  checkbox: "独立复选框",
  switch: "开关",
  tristate: "三态复选框",
  checkboxGroup: "复选框组",
  multiSelect: "可搜索多选框",
};
const freshField = (n: number): Field => ({
  key: `field_${n}`,
  label: "新字段",
  kind: "text",
  required: false,
  default: "",
});
export function TemplateManager({
  active,
  client,
  workspace,
  onApply,
  onClose,
}: {
  active: Template;
  client: DesktopClient;
  workspace?: string;
  onApply: (ref: TemplateRef) => Promise<boolean>;
  onClose: () => void;
}) {
  useLocale();
  const [library, setLibrary] = useState<Template[]>([]),
    [draft, setDraft] = useState(() => parseTemplate(active)),
    [base, setBase] = useState(() => parseTemplate(active));
  const [field, setField] = useState(active.fields[0]?.key ?? ""),
    [page, setPage] = useState("visual"),
    [json, setJson] = useState("");
  const [preview, setPreview] = useState<Row>(() => defaults(active)),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [discard, setDiscard] = useState<(() => void) | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [narrowPreview, setNarrowPreview] = useState(false);
  const [deleteRevision, setDeleteRevision] = useState<Template | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    client
      .listTemplates?.()
      .then((v) => {
        if (live) setLibrary(v);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [client]);
  const dirty =
    (!loading && !library.some((t) => templateKey(t) === templateKey(base))) ||
    JSON.stringify(draft) !== JSON.stringify(base) ||
    (page === "json" && json !== JSON.stringify(draft, null, 2));
  const change = (fn: (next: Template) => void) => {
    const next = structuredClone(draft);
    fn(next);
    setDraft(next);
    setNotice("");
  };
  const load = (t: Template) => {
    const next = parseTemplate(t);
    setDraft(next);
    setBase(next);
    setJson(JSON.stringify(next, null, 2));
    setSelectedGroup(null);
    setField(next.fields[0]?.key ?? "");
    setPreview(defaults(next));
    setError("");
    setNotice("");
  };
  const guard = (action: () => void) => {
    if (dirty) setDiscard(() => action);
    else action();
  };
  const f = !selectedGroup
    ? draft.fields.find((f) => f.key === field)
    : undefined;
  const selected = draft.ui?.groups.find((g) => g.id === selectedGroup);
  const item = draft.ui?.groups
    .flatMap((g) => g.items)
    .find((i) => i.field === field);
  const group = draft.ui?.groups.find((g) =>
    g.items.some((i) => i.field === field),
  );
  const updateField = (patch: Partial<Field>) =>
    change((t) => {
      const f = t.fields.find((f) => f.key === field)!;
      Object.assign(f, patch);
    });
  const move = (key: string, targetGroup: string, before?: string) =>
    change((t) => {
      const all = t.ui!.groups;
      const source = all.find((g) => g.items.some((i) => i.field === key));
      const item = source?.items.find((i) => i.field === key);
      if (!item || key === before) return;
      source!.items = source!.items.filter((i) => i.field !== key);
      const target = all.find((g) => g.id === targetGroup)!;
      const index = target.items.findIndex((i) => i.field === before);
      target.items.splice(index < 0 ? target.items.length : index, 0, item);
    });
  const fieldDrag = useFieldDrag(move, busy || loading);
  const step = (key: string, direction: number) =>
    change((t) => {
      const g = t.ui!.groups.find((g) => g.items.some((i) => i.field === key))!;
      const i = g.items.findIndex((i) => i.field === key);
      if (i + direction < 0 || i + direction >= g.items.length) return;
      [g.items[i], g.items[i + direction]] = [
        g.items[i + direction],
        g.items[i],
      ];
    });
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const value = parseTemplate(page === "json" ? JSON.parse(json) : draft);
      const expected = library.some((t) => t.id === value.id)
        ? base.id === value.id
          ? (base.revision ?? 1)
          : 0
        : 0;
      if (!client.saveTemplate) throw new Error("模板存储不可用");
      const saved = await client.saveTemplate(value, expected);
      setLibrary((l) => [...l, saved]);
      load(saved);
      setNotice(`已保存修订 ${saved.revision}，可应用到当前工作区。`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const removeRevision = async () => {
    if (!deleteRevision || busy) return;
    setNotice("");
    setBusy(true);
    setError("");
    try {
      if (!client.deleteTemplate) throw new Error("模板存储不可用");
      const remaining = await client.deleteTemplate(
        templateRef(deleteRevision),
      );
      setLibrary(remaining);
      load(
        remaining.find((t) => templateKey(t) === templateKey(active)) ??
          remaining[0],
      );
      setDeleteRevision(null);
      setNotice(t("已删除模板修订，标注文件不受影响。"));
    } catch (error) {
      setDeleteRevision(null);
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const switchPage = (next: string) => {
    try {
      if (page === "json") {
        const value = parseTemplate(JSON.parse(json));
        setDraft(value);
        if (!value.fields.some((f) => f.key === field))
          setField(value.fields[0]?.key ?? "");
        if (!value.ui?.groups.some((g) => g.id === selectedGroup))
          setSelectedGroup(null);
        setPreview(defaults(value));
      }
      if (next === "json") setJson(JSON.stringify(draft, null, 2));
      setPage(next);
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  };
  const importFile = async (file: File) => {
    try {
      if (file.size > 512 * 1024) throw new Error("模板文件超过 512 KiB");
      const value = parseTemplate(JSON.parse(await file.text()));
      guard(() => {
        setDraft(value);
        setJson(JSON.stringify(value, null, 2));
        setSelectedGroup(null);
        setField(value.fields[0].key);
        setPage("visual");
        setNotice(
          "已导入草稿，请检查后保存。相同 ID 的模板需要基于库中最新修订编辑。",
        );
      });
    } catch (e) {
      setError(errorText(e));
    }
  };
  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      if (await onApply(templateRef(draft)))
        setNotice("模板已应用，历史标注未改写。");
      else setError("应用未完成，请查看工作区错误提示。");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const canApply = !busy && !loading && !dirty && !!workspace &&
    library.some((t) => templateKey(t) === templateKey(draft));
  const reorderSelected = (direction: number) => {
    if (!selectedGroup) { step(field, direction); return; }
    change((next) => {
      const list = next.ui!.groups;
      const index = list.findIndex((g) => g.id === selectedGroup);
      if (index + direction < 0 || index + direction >= list.length) return;
      [list[index], list[index + direction]] = [list[index + direction], list[index]];
    });
  };
  const changes = templateChanges(active, draft);
  const latest = library.filter(
    (t) =>
      !library.some(
        (o) => o.id === t.id && (o.revision ?? 1) > (t.revision ?? 1),
      ),
  );
  const choices = [
    ...latest,
    ...(!latest.some((t) => templateKey(t) === templateKey(base))
      ? [base]
      : []),
  ];
  return (
    <>
      <KeyboardActions scope=".template-manager" blocked={busy || loading || !!discard || !!deleteRevision}
        items={[
          { id: "saveTemplate", label: t("保存新修订"), action: () => void save() },
          { id: "applyTemplate", label: t("应用到工作区"), disabled: !canApply, action: () => void apply() },
          { id: "templateUp", label: t("上移选中分组或字段"), disabled: page !== "visual" || !field && !selectedGroup, action: () => reorderSelected(-1) },
          { id: "templateDown", label: t("下移选中分组或字段"), disabled: page !== "visual" || !field && !selectedGroup, action: () => reorderSelected(1) },
        ]}
      />
      <Dialog
        open
        className="template-manager"
        title={t("标注模板")}
        description={`当前：${active.name} · 修订 ${active.revision ?? 1}${workspace ? ` · ${workspace}` : " · 未打开工作区"}`}
        onClose={() => guard(onClose)}
        busy={busy}
        footer={
          <>
            <span className="muted template-save-status" role="status">
              {t(dirty ? "有未保存的修改" : "模板修订已保存")}
            </span>
            <div className="template-footer-actions">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => guard(onClose)}
            >
              {t("关闭")}
            </Button>
            <IconButton label={t("保存新修订")} shortcutId="saveTemplate" size="default" variant="default"
              disabled={busy || loading} onClick={() => void save()}>
              {t("保存新修订")}
            </IconButton>
            <IconButton label={t("应用到工作区")} shortcutId="applyTemplate" size="default" variant="default"
              disabled={!canApply} onClick={() => void apply()}
            >
              {t("应用到工作区")}
            </IconButton>
            </div>
          </>
        }
      >
        <fieldset
          disabled={busy || loading}
          className="template-manager-content"
        >
          <div className="template-manager-toolbar">
            <Select
              label={t("模板库")}
              value={templateKey(base)}
              options={choices.map((t) => ({
                value: templateKey(t),
                label: `${t.name} · r${t.revision ?? 1}`,
              }))}
              onChange={(v) =>
                guard(() => {
                  const found = choices.find((t) => templateKey(t) === v);
                  if (found) load(found);
                })
              }
            />
            <Button
              variant="outline"
              onClick={() =>
                guard(() => {
                  const f = freshField(1);
                  const next = parseTemplate({
                    schemaVersion: 4,
                    id: `template-${Date.now()}`,
                    revision: 1,
                    name: "新模板",
                    minimumDurationMs: 1,
                    timePrecision: 3,
                    fields: [f],
                    ui: {
                      groups: [
                        {
                          id: "content",
                          label: "标注内容",
                          items: [{ field: f.key, widget: "input" }],
                        },
                      ],
                    },
                  });
                  load(next);
                })
              }
            >
              <Plus size={14} />
              {t("新建")}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                guard(() => {
                  const next = {
                    ...draft,
                    id: `template-${Date.now()}`,
                    name: `${draft.name} 副本`,
                    revision: 1,
                  };
                  load(next);
                })
              }
            >
              <Copy size={14} />
              {t("复制")}
            </Button>
            <Button variant="ghost" onClick={() => upload.current?.click()}>
              <Upload size={14} />
              {t("导入")}
            </Button>
            <Button
              variant="ghost"
              onClick={async () => {
                try {
                  await exportTemplate(
                    parseTemplate(page === "json" ? JSON.parse(json) : draft),
                  );
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              <Download size={14} />
              {t("导出")}
            </Button>
            <Button
              variant="ghost"
              disabled={
                !library.some((t) => templateKey(t) === templateKey(base))
              }
              onClick={() => guard(() => setDeleteRevision(base))}
            >
              <Trash2 size={14} />
              {t("删除模板修订")}
            </Button>
            <input
              ref={upload}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importFile(file);
                e.target.value = "";
              }}
            />
          </div>
          <fieldset
            className="template-manager-meta"
            disabled={page === "json"}
          >
            <label>
              {t("模板名称")}
              <Input
                value={draft.name}
                onChange={(e) =>
                  change((t) => {
                    t.name = e.target.value;
                  })
                }
              />
            </label>
            <label>
              {t("模板 ID")}
              <Input
                value={draft.id}
                disabled={library.some((t) => t.id === base.id)}
                onChange={(e) =>
                  change((t) => {
                    t.id = e.target.value;
                  })
                }
              />
            </label>
            <label>
              {t("绘图区标签")}
              <Select
                label={t("绘图区标签字段")}
                value={draft.presentation?.primaryField ?? ""}
                options={[
                  { value: "", label: t("通用标注标签") },
                  ...draft.fields
                    .filter((f) => ["text", "select"].includes(f.kind))
                    .map((f) => ({ value: f.key, label: f.label })),
                ]}
                onChange={(v) =>
                  change((t) => {
                    t.presentation = { primaryField: v };
                  })
                }
              />
            </label>
          </fieldset>
          <div
            className="template-editor-tabs"
            role="tablist"
            aria-label={t("模板编辑方式")}
          >
            {[
              ["visual", "可视化"],
              ["json", "JSON"],
            ].map(([id, label]) => (
              <Button
                key={id}
                role="tab"
                aria-selected={page === id}
                variant={page === id ? "outline" : "ghost"}
                onClick={() => switchPage(id)}
              >
                {t(label)}
              </Button>
            ))}
          </div>
          {loading && <p role="status">{t("正在加载模板库…")}</p>}
          {error && (
            <p className="template-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="template-notice">
              {notice}
            </p>
          )}
          {page === "visual" && (
            <div className="template-editor-columns">
              <div className="template-field-list" aria-label={t("分组和字段")}>
                {groups(draft).map((g, gi) => (
                  <section
                    key={g.id}
                    className="template-editor-group"
                    data-drop-group={g.id}
                    data-drop-end={fieldDrag.destination?.group === g.id && !fieldDrag.destination.before || undefined}
                  >
                    <div className="template-editor-group-heading">
                      <Button
                        variant="ghost"
                        aria-pressed={selectedGroup === g.id}
                        onClick={() => setSelectedGroup(g.id)}
                      >
                        <span>{g.label || t("未命名分组")}</span>
                      </Button>
                      <IconButton
                        label={t("分组上移")}
                        disabled={gi === 0}
                        onClick={() =>
                          change((t) => {
                            const a = t.ui!.groups;
                            [a[gi - 1], a[gi]] = [a[gi], a[gi - 1]];
                          })
                        }
                      >
                        <ArrowUp size={13} />
                      </IconButton>
                      <IconButton
                        label={t("分组下移")}
                        disabled={gi === groups(draft).length - 1}
                        onClick={() =>
                          change((t) => {
                            const a = t.ui!.groups;
                            [a[gi + 1], a[gi]] = [a[gi], a[gi + 1]];
                          })
                        }
                      >
                        <ArrowDown size={13} />
                      </IconButton>
                      <IconButton
                        label={t(
                          groups(draft).length === 1
                            ? "至少保留一个分组"
                            : "删除分组并保留字段",
                        )}
                        disabled={groups(draft).length === 1}
                        onClick={() => {
                          setDraft(removeTemplateGroup(draft, g.id));
                          if (selectedGroup === g.id) setSelectedGroup(null);
                        }}
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </div>
                    {g.items.map((i, index) => (
                      <div
                        className="template-field-list-row"
                        data-selected={!selectedGroup && field === i.field}
                        key={i.field}
                        data-drop-field={i.field}
                        data-dragging={fieldDrag.dragging === i.field || undefined}
                        data-drop-before={fieldDrag.destination?.group === g.id && fieldDrag.destination.before === i.field || undefined}
                      >
                        <Button
                          variant="ghost" size="icon"
                          className="template-drag-handle"
                          aria-label={t("拖动字段：{0}", [draft.fields.find((f) => f.key === i.field)?.label ?? i.field])}
                          onFocus={() => { setSelectedGroup(null); setField(i.field); }}
                          {...fieldDrag.handlers(i.field)}
                        ><GripVertical size={13} /></Button>
                        <Button
                          className="template-field-select"
                          variant="ghost"
                          onClick={() => {
                            setSelectedGroup(null);
                            setField(i.field);
                          }}
                        >
                          <span>
                            {draft.fields.find((f) => f.key === i.field)?.label}
                          </span>
                        </Button>
                        <IconButton
                          label={t("字段上移")}
                          disabled={index === 0}
                          onClick={() => step(i.field, -1)}
                        >
                          <ArrowUp size={13} />
                        </IconButton>
                        <IconButton
                          label={t("字段下移")}
                          disabled={index === g.items.length - 1}
                          onClick={() => step(i.field, 1)}
                        >
                          <ArrowDown size={13} />
                        </IconButton>
                      </div>
                    ))}
                    {!g.items.length && (
                      <p className="muted">{t("将字段拖到此处")}</p>
                    )}
                  </section>
                ))}
                <div className="template-add-actions">
                  <Button
                    variant="outline"
                    disabled={draft.fields.length >= 64}
                    onClick={() => {
                      let n = draft.fields.length + 1;
                      while (draft.fields.some((f) => f.key === `field_${n}`))
                        n++;
                      const f = freshField(n);
                      change((t) => {
                        t.fields.push(f);
                        (
                          t.ui!.groups.find((g) => g.id === selectedGroup) ??
                          t.ui!.groups[0]
                        ).items.push({
                          field: f.key,
                          widget: "input",
                        });
                      });
                      setSelectedGroup(null);
                      setField(f.key);
                    }}
                  >
                    <Plus size={14} />
                    {t("字段")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={groups(draft).length >= 32}
                    onClick={() => {
                      const id = `group-${Date.now()}`;
                      change((next) =>
                        next.ui!.groups.push({
                          id,
                          label: "新分组",
                          items: [],
                        }),
                      );
                      setSelectedGroup(id);
                    }}
                  >
                    <Plus size={14} />
                    {t("分组")}
                  </Button>
                </div>
              </div>
              <div className="template-properties-and-preview">
                <div className="template-field-properties">
                  {selected && (
                    <GroupLayoutEditor
                      group={selected}
                      onChange={(group) =>
                        change((next) => {
                          const index = next.ui!.groups.findIndex(
                            (g) => g.id === group.id,
                          );
                          next.ui!.groups[index] = group;
                        })
                      }
                    />
                  )}
                  {f && item && (
                    <>
                      <h3>{f.label || "字段属性"}</h3>
                      <section className="template-property-section">
                        <h4>{t("标签与提示")}</h4>
                        <div className="template-property-pair">
                          <label>
                            {t("显示名称")}
                            <Input
                              value={f.label}
                              onChange={(e) =>
                                updateField({ label: e.target.value })
                              }
                            />
                          </label>
                          <label>
                            {t("字段 key")}
                            <Input
                              value={f.key}
                              disabled={library.some(
                                (t) =>
                                  t.id === draft.id &&
                                  t.fields.some((x) => x.key === f.key),
                              )}
                              onChange={(e) => {
                                const value = e.target.value;
                                if (
                                  draft.fields.some(
                                    (f) => f.key === value && f.key !== field,
                                  )
                                ) {
                                  setError("字段 key 不能重复");
                                  return;
                                }
                                change((t) => {
                                  t.fields.find((v) => v.key === field)!.key =
                                    value;
                                  for (const g of t.ui!.groups)
                                    for (const i of g.items)
                                      if (i.field === field) i.field = value;
                                  if (t.presentation?.primaryField === field)
                                    t.presentation.primaryField = value;
                                });
                                setField(value);
                              }}
                            />
                          </label>
                        </div>
                        <Checkbox
                          label={t("显示标签")}
                          checked={item.showLabel !== false}
                          onChange={(showLabel) =>
                            change((next) => {
                              next
                                .ui!.groups.flatMap((g) => g.items)
                                .find((i) => i.field === field)!.showLabel =
                                showLabel;
                            })
                          }
                        />
                        <Checkbox
                          label={t("必填（布尔值“否”也属于已填写）")}
                          checked={f.required}
                          onChange={(required) => updateField({ required })}
                        />
                        <label>
                          {t("填写说明")}
                          <Input
                            value={f.description ?? ""}
                            onChange={(e) =>
                              updateField({ description: e.target.value })
                            }
                          />
                        </label>
                      </section>
                      <section className="template-property-section">
                        <h4>{t("控件与数据")}</h4>
                        <div className="template-property-pair">
                          <label>
                            {t("数据类型")}
                            <Select
                              label={t("字段数据类型")}
                              value={f.kind}
                              options={Object.entries(kindNames).map(
                                ([value, label]) => ({
                                  value,
                                  label: t(label),
                                }),
                              )}
                              onChange={(value) =>
                                change((t) => {
                                  const kind = value as Field["kind"];
                                  const current = t.fields.find(
                                    (f) => f.key === field,
                                  )!;
                                  Object.assign(current, {
                                    kind,
                                    default:
                                      kind === "boolean"
                                        ? "no"
                                        : kind === "multiselect"
                                          ? "[]"
                                          : "",
                                    options: ["select", "multiselect"].includes(
                                      kind,
                                    )
                                      ? [{ value: "option_1", label: "选项 1" }]
                                      : undefined,
                                    minItems: undefined,
                                    multiline: undefined,
                                  });
                                  t
                                    .ui!.groups.flatMap((g) => g.items)
                                    .find((i) => i.field === field)!.widget =
                                    defaultWidget(current);
                                  if (
                                    t.presentation?.primaryField === field &&
                                    !["text", "select"].includes(kind)
                                  )
                                    t.presentation.primaryField = "";
                                })
                              }
                            />
                          </label>
                          <label>
                            {t("显示控件")}
                            <Select
                              label={t("字段显示控件")}
                              value={item.widget}
                              options={widgets[f.kind].map((value) => ({
                                value,
                                label: t(widgetNames[value]),
                              }))}
                              onChange={(v) =>
                                change((t) => {
                                  t
                                    .ui!.groups.flatMap((g) => g.items)
                                    .find((i) => i.field === field)!.widget =
                                    v as Widget;
                                })
                              }
                            />
                          </label>
                        </div>
                        {["select", "multiselect"].includes(f.kind) && (
                          <div className="template-options">
                            <h4>{t("选项 · 左侧保存值，右侧显示名")}</h4>
                            {f.options?.map((o, index) => (
                              <div key={index}>
                                <Input
                                  aria-label={`选项 ${index + 1} 保存值`}
                                  value={o.value}
                                  onChange={(e) =>
                                    updateField({
                                      options: f.options!.map((o, i) =>
                                        i === index
                                          ? { ...o, value: e.target.value }
                                          : o,
                                      ),
                                    })
                                  }
                                />
                                <Input
                                  aria-label={`选项 ${index + 1} 显示名`}
                                  value={o.label}
                                  onChange={(e) =>
                                    updateField({
                                      options: f.options!.map((o, i) =>
                                        i === index
                                          ? { ...o, label: e.target.value }
                                          : o,
                                      ),
                                    })
                                  }
                                />
                                <IconButton
                                  label={`删除选项 ${index + 1}`}
                                  onClick={() =>
                                    updateField({
                                      options: f.options!.filter(
                                        (_, i) => i !== index,
                                      ),
                                    })
                                  }
                                >
                                  <Trash2 size={14} />
                                </IconButton>
                              </div>
                            ))}
                            <Button
                              variant="outline"
                              disabled={(f.options?.length ?? 0) >= 200}
                              onClick={() =>
                                updateField({
                                  options: [
                                    ...(f.options ?? []),
                                    {
                                      value: `option_${(f.options?.length ?? 0) + 1}`,
                                      label: "新选项",
                                    },
                                  ],
                                })
                              }
                            >
                              {t("添加选项")}
                            </Button>
                          </div>
                        )}
                        <div className="template-default">
                          <h4>{t("新增标注默认值")}</h4>
                          <TemplateFields
                            template={{
                              ...draft,
                              fields: [f],
                              ui: {
                                groups: [
                                  {
                                    id: "default",
                                    label: "",
                                    items: [
                                      { field: f.key, widget: item.widget },
                                    ],
                                  },
                                ],
                              },
                            }}
                            row={{ [f.key]: f.default }}
                            onChange={(_, value) =>
                              updateField({ default: value })
                            }
                          />
                        </div>
                        {f.kind === "multiselect" && (
                          <label>
                            {t("最少选择数")}
                            <Input
                              type="number"
                              min={0}
                              max={200}
                              value={f.minItems ?? 0}
                              onChange={(e) =>
                                updateField({
                                  minItems: e.target.valueAsNumber || 0,
                                })
                              }
                            />
                          </label>
                        )}
                        {f.kind === "text" && item.widget === "combobox" && (
                          <label>
                            {t("建议词（每行一个，仍允许自由输入）")}
                            <Textarea
                              rows={3}
                              value={fieldSuggestions(f).join("\n")}
                              onChange={(e) =>
                                updateField({
                                  suggestions: e.target.value
                                    .split("\n")
                                    .filter(Boolean),
                                })
                              }
                            />
                          </label>
                        )}
                      </section>
                      <section className="template-property-section">
                        <h4>{t("位置")}</h4>
                        <div className="template-property-pair">
                          <label>
                            {t("所在分组")}
                            <Select
                              label={t("字段所在分组")}
                              value={group?.id ?? ""}
                              options={groups(draft).map((g) => ({
                                value: g.id,
                                label: g.label || t("未命名分组"),
                              }))}
                              onChange={(v) => move(field, v)}
                            />
                          </label>
                          <label>
                            {t("占用空间")}
                            <Select
                              label={t("字段占用空间")}
                              value={item.span ?? "auto"}
                              options={[
                                { value: "full", label: t("独占一行") },
                                {
                                  value: "auto",
                                  label: t("自动"),
                                },
                              ]}
                              onChange={(v) =>
                                change((t) => {
                                  t
                                    .ui!.groups.flatMap((g) => g.items)
                                    .find((i) => i.field === field)!.span =
                                    v as "full" | "auto";
                                })
                              }
                            />
                          </label>
                        </div>
                        <label>
                          {t("字段标签布局")}
                          <Select
                            label={t("字段标签布局")}
                            value={item.labelPlacement ?? "left"}
                            disabled={item.showLabel === false}
                            options={[
                              {
                                value: "left",
                                label: t("左侧标签 / 右侧控件"),
                              },
                              { value: "top", label: t("上方标签 / 下方控件") },
                            ]}
                            onChange={(value) =>
                              change((next) => {
                                const item = next
                                  .ui!.groups.flatMap((g) => g.items)
                                  .find((i) => i.field === field)!;
                                item.labelPlacement = value as "left" | "top";
                              })
                            }
                          />
                        </label>
                        {[
                          "checkbox",
                          "tristate",
                          "switch",
                          "radio",
                          "checkboxGroup",
                        ].includes(item.widget) && (
                          <label>
                            {t("内容对齐")}
                            <Select
                              label={t("内容对齐")}
                              value={item.contentAlign ?? "left"}
                              options={[
                                { value: "left", label: t("左对齐") },
                                { value: "center", label: t("居中") },
                                { value: "right", label: t("右对齐") },
                              ]}
                              onChange={(value) =>
                                change((next) => {
                                  next
                                    .ui!.groups.flatMap((g) => g.items)
                                    .find(
                                      (i) => i.field === field,
                                    )!.contentAlign = value as
                                    "left" | "center" | "right";
                                })
                              }
                            />
                          </label>
                        )}
                      </section>
                      <Button
                        variant="outline"
                        disabled={draft.fields.length <= 1}
                        onClick={() => {
                          change((t) => {
                            t.fields = t.fields.filter((v) => v.key !== field);
                            for (const g of t.ui!.groups)
                              g.items = g.items.filter(
                                (i) => i.field !== field,
                              );
                            if (t.presentation?.primaryField === field)
                              t.presentation.primaryField = "";
                          });
                          setField(
                            draft.fields.find((v) => v.key !== field)?.key ??
                              "",
                          );
                        }}
                      >
                        {t("移除字段（保留历史列）")}
                      </Button>
                    </>
                  )}
                </div>
                <div className="template-editor-preview">
                  <h3>{t("填写预览")}</h3>
                  <Checkbox
                    label={t("窄宽度预览")}
                    checked={narrowPreview}
                    onChange={setNarrowPreview}
                  />
                  <p className="muted">
                    {t("试填仅用于预览，不会写入标注文件。")}
                  </p>
                  <div
                    className="template-live-preview"
                    data-narrow={narrowPreview}
                  >
                    <TemplateFields
                      template={draft}
                      row={preview}
                      selectedField={selectedGroup ? undefined : field}
                      selectedGroup={selectedGroup ?? undefined}
                      onChange={(key, value) =>
                        setPreview((row) => ({ ...row, [key]: value }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
          {page === "json" && (
            <label className="template-json-label">
              {t("JSON 配置")}
              <Textarea
                aria-label={t("模板 JSON")}
                className="template-json"
                spellCheck={false}
                value={json}
                onChange={(e) => setJson(e.target.value)}
              />
            </label>
          )}
          {!!changes.length && (
            <div className="template-impact">
              <strong>{t("与当前工作区模板的差异")}</strong>
              <ul>
                {changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </fieldset>
      </Dialog>
      <AlertDialog
        open={!!deleteRevision}
        onClose={() => {
          if (!busy) setDeleteRevision(null);
        }}
        title={t("删除模板修订？")}
        description={t(
          "删除 {0} · r{1}，此操作不能撤销。正在使用的修订会受到保护，历史标注文件不受影响。",
          [deleteRevision?.name ?? "", deleteRevision?.revision ?? 1],
        )}
        footer={
          <>
            <AlertDialogCancel asChild>
              <Button variant="outline" disabled={busy}>
                {t("取消")}
              </Button>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void removeRevision()}
            >
              {t("删除")}
            </Button>
          </>
        }
      />
      <AlertDialog
        open={!!discard}
        title={t("放弃模板草稿？")}
        description={t(
          "尚未保存的模板修改会丢失。已保存的模板和标注文件不受影响。",
        )}
        onClose={() => setDiscard(null)}
        footer={
          <>
            <AlertDialogCancel asChild>
              <Button variant="outline">{t("继续编辑")}</Button>
            </AlertDialogCancel>
            <Button
              onClick={() => {
                const action = discard;
                setDiscard(null);
                action?.();
              }}
            >
              {t("放弃修改")}
            </Button>
          </>
        }
      />
    </>
  );
}
