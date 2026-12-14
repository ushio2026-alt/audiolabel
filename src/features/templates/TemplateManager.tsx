import { TemplateJsonEditor } from "./TemplateJsonEditor";
import { KeyboardActions } from "../shortcuts/ShortcutContext";
import { useFieldDrag } from "./use-field-drag";
import { t, useLocale } from "../../lib/i18n";
import { useEffect, useRef, useState, useMemo, useSyncExternalStore } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  GripVertical,
  Plus,
  Trash2,
  Upload,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/ui/tabs";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  IconButton,
  Select,
  Tooltip,
} from "../../components/ui/controls";
import {
  AlertDialog,
  AlertDialogCancel,
} from "../../components/ui/alert-dialog";
import type {
  DesktopClient,
  AnnotationFormat,
  Field,
  Row,
  Template,
  TemplateRef,
} from "../../lib/contracts";
import { defaults } from "../../lib/annotation";
import {
  removeTemplateGroup,
  groups,
  parseTemplate,
  orderedFields,
  templateChanges,
  templateCaption,
  templateKey,
  templateRef,
} from "./template-model";
import { TemplateSettingsEditor } from "./TemplateSettingsEditor";
import { TemplatePreviewPanel } from "./TemplatePreviewPanel";
import { FieldSettingsEditor } from "./FieldSettingsEditor";
import { TemplateMigrationSession, type MigrationAdapter } from "./template-migration-session";
import { TemplateMigrationDialog } from "./TemplateMigrationDialog";
import { GroupLayoutEditor } from "./GroupLayoutEditor";
import { errorText } from "../../lib/desktop";
import { exportTemplate } from "./template-files";
import { notify } from "../notifications/notifications";
import { reconcileTemplatePreview } from "./template-preview";
const freshField = (n: number): Field => ({
  key: `field_${n}`,
  identity: crypto.randomUUID(),
  label: "新字段",
  kind: "text",
  required: false,
  default: "",
});
export function TemplateManager({
  active,
  templateBound = true,
  client,
  workspace,
  fileName,
  format = "txt",
  onApply,
  migration,
  onClose,
}: {
  active: Template;
  templateBound?: boolean;
  client: DesktopClient;
  workspace?: string;
  fileName?: string;
  format?: AnnotationFormat;
  onApply: (ref: TemplateRef) => Promise<boolean>;
  migration?: MigrationAdapter;
  onClose: () => void;
}) {
  useLocale();
  const [library, setLibrary] = useState<Template[]>([]),
    [draft, setDraft] = useState(() => parseTemplate(active)),
    [base, setBase] = useState(() => parseTemplate(active));
  const [field, setField] = useState(orderedFields(active)[0]?.key ?? ""),
    [page, setPage] = useState("visual"),
    [json, setJson] = useState("");
  const [preview, setPreview] = useState<Row>(() => defaults(active)),
    [localBusy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [discard, setDiscard] = useState<(() => void) | null>(null);
  const reportError = (message: string) => { if (message) notify("error", message, "template-manager-error"); };
  const reportNotice = (message: string) => { if (message) notify("success", message, "template-manager-success"); };
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [expandedPreview, setExpandedPreview] = useState(false);
  const [deleteRevision, setDeleteRevision] = useState<Template | null>(null);
  const adapter = useRef(migration); adapter.current=migration;
  const migrationSession = useMemo(() => new TemplateMigrationSession({
    plan: request => { if (!adapter.current) throw new Error("当前环境不支持模板迁移"); return adapter.current.plan(request); },
    apply: id => { if (!adapter.current) throw new Error("当前环境不支持模板迁移"); return adapter.current.apply(id); },
    status: () => adapter.current?.status() ?? Promise.resolve(null),
    recover: () => { if (!adapter.current) throw new Error("当前环境不支持模板迁移"); return adapter.current.recover(); },
  }), []);
  const migrationState = useSyncExternalStore(migrationSession.subscribe,migrationSession.getSnapshot);
  useEffect(() => () => migrationSession.dispose(), [migrationSession]);
  const busy = localBusy || ['checking','confirm','running','recovering','recoveryRequired'].includes(migrationState.phase);
  const upload = useRef<HTMLInputElement>(null);
  const operating = useRef(false);
  useEffect(() => {
    let live = true;
    client
      .listTemplates?.()
      .then((v) => {
        if (!live) return;
        setLibrary(v);
        if (!workspace || !templateBound) {
          const selected = [...v].sort((a, b) => (b.revision ?? 1) - (a.revision ?? 1));
          const initial = selected.find(item => item.id === active.id) ?? selected[0];
          if (initial) load(initial);
        }
      })
      .catch((e) => {
        if (live) reportError(errorText(e));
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
    setPreview(row => reconcileTemplatePreview(draft, next, row));
    setDraft(next);
  };
  const load = (t: Template, showSettings = false, preserveSelection = false) => {
    const next = parseTemplate(t);
    setDraft(next);
    setBase(next);
    setJson(JSON.stringify(next, null, 2));
    setSelectedGroup(preserveSelection && next.ui?.groups.some(group => group.id === selectedGroup) ? selectedGroup : null);
    setField(showSettings || preserveSelection && !field ? "" : preserveSelection && next.fields.some(item => item.key === field) ? field : orderedFields(next)[0]?.key ?? "");
    setPreview(defaults(next));
  };
  useEffect(() => {
    if (!migrationState.result) return;
    const saved=migrationState.result.template;
    setLibrary(items => [...items.filter(item=>templateKey(item)!==templateKey(saved)),saved]);
    load(saved, false, true);
    reportNotice(t("已应用 {0}，标注字段已同步并保留原文备份。", [templateCaption(saved)]));
    reportError(migrationState.result.documentError ?? "");
  }, [migrationState.result]);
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
  const persistDraft = async () => {
    const value = parseTemplate(page === "json" ? JSON.parse(json) : draft);
    // Revisions are immutable: editing an older one creates a new head. The
    // observed library head still detects changes made by another window.
    const expected = Math.max(0, ...library.filter(item => item.id === value.id).map(item => item.revision ?? 1));
    if (!client.saveTemplate) throw new Error("模板存储不可用");
    const saved = await client.saveTemplate(value, expected);
    setLibrary((items) => [...items.filter(item => templateKey(item) !== templateKey(saved)), saved]);
    load(saved, false, true);
    return saved;
  };
  const save = async () => {
    if (operating.current) return;
    operating.current = true;
    setBusy(true);
    try {
      const saved = await persistDraft();
      reportNotice(t("已保存 {0}，可应用到当前工作区。", [templateCaption(saved)]));
    } catch (e) {
      reportError(errorText(e));
    } finally {
      operating.current = false;
      setBusy(false);
    }
  };
  const removeRevision = async () => {
    if (!deleteRevision || busy) return;
    setBusy(true);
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
      reportNotice(t("已删除模板修订，标注文件不受影响。"));
    } catch (error) {
      setDeleteRevision(null);
      reportError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const switchPage = (next: string) => {
    try {
      if (page === "json") {
        const value = parseTemplate(JSON.parse(json));
        setDraft(value);
        if (field && !value.fields.some((f) => f.key === field))
          setField(value.fields[0]?.key ?? "");
        if (!value.ui?.groups.some((g) => g.id === selectedGroup))
          setSelectedGroup(null);
        setPreview(defaults(value));
      }
      if (next === "json") setJson(JSON.stringify(draft, null, 2));
      setPage(next);
    } catch (e) {
      reportError(errorText(e));
    }
  };
  const importFile = async (file: File) => {
    try {
      if (file.size > 512 * 1024) throw new Error("模板文件超过 512 KiB");
      const value = parseTemplate(JSON.parse(await file.text()));
      guard(() => {
        setDraft(value);
        setJson(JSON.stringify(value, null, 2));
        setPreview(defaults(value));
        setSelectedGroup(null);
        setField(value.fields[0].key);
        setPage("visual");
        reportNotice(
          "已导入草稿，请检查后保存。保存将创建新修订，不会修改已有修订。",
        );
      });
    } catch (e) {
      reportError(errorText(e));
    }
  };
  const refreshLibrary = async () => {
    if (busy || !client.listTemplates) return;
    setBusy(true);
    try {if(workspace && migration?.refresh)await migration.refresh();setLibrary(await client.listTemplates());reportNotice("模板库已刷新，当前草稿保留。请重新检查并应用。");}
    catch (error) {reportError(errorText(error));if(error && typeof error === "object" && "code" in error && error.code === "MigrationRecoveryRequired")migrationSession.requireRecovery(errorText(error));}
    finally {setBusy(false);}
  };
  const apply = async () => {
    if (operating.current || !workspace) return;
    operating.current = true;
    setBusy(true);
    try {
      if (migration && templateBound) {
        const value=parseTemplate(page === "json" ? JSON.parse(json) : draft);
        const expectedRevision=Math.max(0,...library.filter(item=>item.id===value.id).map(item=>item.revision??1));
        await migrationSession.prepare(dirty ? {candidate:value,expectedRevision} : {template:templateRef(value),expectedRevision});
        return;
      }
      if (templateBound && draft.fields.some(f=>active.fields.some(old=>(old.identity??old.key)===(f.identity??f.key)&&old.key!==f.key))) throw new Error("当前环境不支持模板迁移");
      const value = dirty ? await persistDraft() : draft;
      if (await onApply(templateRef(value)))
        reportNotice(t("已应用 {0}，历史标注已保留。", [templateCaption(value)]));
      else reportError("模板已保存，应用未完成，请查看工作区错误提示并重试。");
    } catch (e) {
      reportError(errorText(e));
    } finally {
      operating.current = false;
      setBusy(false);
    }
  };
  const canApply = !busy && !loading && !!workspace;
  const applyLabel = t(dirty ? "保存并应用到工作区" : "应用到工作区");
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
  // Keep saved revisions stable while switching; a draft may not yet exist in the library.
  const choices = [...new Map([...library, base].map(item => [templateKey(item), item])).values()]
    .sort((a, b) => a.id.localeCompare(b.id) || (b.revision ?? 1) - (a.revision ?? 1));
  return (
    <>
      <KeyboardActions scope=".template-manager" blocked={busy || loading || !!discard || !!deleteRevision || expandedPreview}
        items={[
          { id: "saveTemplate", label: t("保存新修订"), action: () => void save() },
          { id: "applyTemplate", label: applyLabel, disabled: !canApply, action: () => void apply() },
          { id: "templateUp", label: t("上移选中分组或字段"), disabled: page !== "visual" || !field && !selectedGroup, action: () => reorderSelected(-1) },
          { id: "templateDown", label: t("下移选中分组或字段"), disabled: page !== "visual" || !field && !selectedGroup, action: () => reorderSelected(1) },
        ]}
      />
      <Dialog
        open
        className="template-manager"
        title={t("标注模板")}
        description={workspace ? templateBound ? t("工作区 {0} · 已应用 {1} · r{2}", [workspace, active.name, active.revision ?? 1]) : t("工作区 {0} · 未选择模板", [workspace]) : t("未打开工作区 · 仅管理模板库")}
        onClose={() => guard(onClose)}
        busy={busy}
        footer={
          <>
            <div className="template-footer-actions">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => guard(onClose)}
            >
              {t("关闭")}
            </Button>
            <IconButton label={t("保存新修订")} shortcutId="saveTemplate" size="default" variant={workspace ? "outline" : "default"}
              disabled={busy || loading} onClick={() => void save()}>
              {t("保存新修订")}
            </IconButton>
            <IconButton label={applyLabel} shortcutId="applyTemplate" size="default" variant={workspace ? "default" : "outline"}
              disabled={!canApply} onClick={() => void apply()}
            >
              {applyLabel}
            </IconButton>
            </div>
          </>
        }
      >
        <fieldset
          disabled={busy || loading}
          className="template-manager-content"
          aria-busy={busy || loading}
        >
          <Tabs className="tabs template-editor" value={page} onValueChange={switchPage}>
          <div className="template-manager-toolbar">
            <Select label={t("模板")} value={base.id}
              options={choices.filter((item, index) => choices.findIndex(other => other.id === item.id) === index).map(item => ({ value: item.id, label: item.id === base.id ? base.name : item.name }))}
              onChange={id => guard(() => { const next = choices.find(item => item.id === id); if (next) load(next); })} />
            <Select
              label={t("模板修订")}
              value={templateKey(base)}
              options={choices.filter(item => item.id === base.id).map((t) => ({
                value: templateKey(t),
                label: `r${t.revision ?? 1}`,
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
                    id: `template-${crypto.randomUUID()}`,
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
                  load(next, true);
                })
              }
            >
              <Plus size={14} />
              {t("新建")}
            </Button>
            <Button variant="outline" onClick={() => guard(() => load({ ...draft, id: `template-${crypto.randomUUID()}`, name: `${draft.name} ${t("副本")}`, revision: 1 }, true))}>
              <Copy size={14} />{t("复制")}
            </Button>
            <div className="template-library-actions">
              <IconButton label={t("导入模板")} onClick={() => upload.current?.click()}><Upload size={16} /></IconButton>
              <IconButton label={t("导出模板")} onClick={async () => { try { await exportTemplate(parseTemplate(page === "json" ? JSON.parse(json) : draft)); } catch (error) { reportError(errorText(error)); } }}><Download size={16} /></IconButton>
              <IconButton label={t("删除模板修订")} disabled={!library.some(item => templateKey(item) === templateKey(base))} onClick={() => guard(() => setDeleteRevision(base))}><Trash2 size={16} /></IconButton>
              <IconButton label={t("刷新模板库")} disabled={busy || loading} onClick={() => void refreshLibrary()}><RefreshCw size={16} /></IconButton>
            </div>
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
          <TabsList className="tab-list template-editor-tabs" aria-label={t("模板编辑方式")}>
            <TabsTrigger className="tab-trigger" value="visual">{t("可视化")}</TabsTrigger>
            <TabsTrigger className="tab-trigger" value="json">JSON</TabsTrigger>
          </TabsList>
          </div>
          <TabsContent value="visual" asChild>
            <div className="template-editor-columns">
              <div className="template-field-list" aria-label={t("分组和字段")}>
                <Button variant="ghost" className="template-settings-select" aria-pressed={!field && !selectedGroup}
                  onClick={() => { setField(""); setSelectedGroup(null); }}><Settings2 size={15} />{t("模板设置")}</Button>
                {groups(draft).map((g, gi) => (
                  <section
                    key={g.id}
                    className="template-editor-group"
                    data-drop-group={g.id}
                    data-drop-end={fieldDrag.destination?.group === g.id && !fieldDrag.destination.before || undefined}
                  >
                    <div className="template-editor-group-heading">
                      <Tooltip content={g.label || t("未命名分组")}><Button
                        variant="ghost"
                        aria-pressed={selectedGroup === g.id}
                        onClick={() => setSelectedGroup(g.id)}
                      >
                        <span>{g.label || t("未命名分组")}</span>
                      </Button></Tooltip>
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
                        <Tooltip content={draft.fields.find(f => f.key === i.field)?.label ?? i.field}><Button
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
                        </Button></Tooltip>
                        <IconButton label={t("字段上移")} disabled={index === 0} onClick={() => step(i.field, -1)}><ArrowUp size={13} /></IconButton>
                        <IconButton label={t("字段下移")} disabled={index === g.items.length - 1} onClick={() => step(i.field, 1)}><ArrowDown size={13} /></IconButton>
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
                <div className="template-field-properties"
                  key={selected ? `group:${selected.id}` : f ? `field:${f.identity ?? f.key}` : "template"}>
                  {!f && !selectedGroup && <TemplateSettingsEditor template={draft} row={preview}
                    saved={library.some(item => item.id === base.id)} onChange={change} />}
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
                  {f && item && group && (
                    <>
                      <FieldSettingsEditor
                        template={draft} field={f} item={item} group={group}
                        onChange={change} onMove={id => move(field, id)}
                        onRename={value => {
                          if (draft.fields.some(other => other.key === value && other.key !== field)) {
                            reportError("字段 key 不能重复");
                            return;
                          }
                          change(next => {
                            const target = next.fields.find(v => v.key === field)!;
                            target.identity ??= target.key;
                            target.key = value;
                            for (const g of next.ui!.groups)
                              for (const i of g.items)
                                if (i.field === field) i.field = value;
                            if (next.presentation?.primaryField === field)
                              next.presentation.primaryField = value;
                          });
                          setField(value);
                        }}
                      />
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
                            orderedFields(draft).find((v) => v.key !== field)?.key ??
                              "",
                          );
                        }}
                      >
                        {t("移除字段（保留历史列）")}
                      </Button>
                    </>
                  )}
                </div>
                <TemplatePreviewPanel template={draft} row={preview} field={field} group={selectedGroup ?? undefined}
                  fileName={fileName} format={format} client={client} expanded={expandedPreview} onExpandedChange={setExpandedPreview}
                  onChange={(key, value) => setPreview(row => ({ ...row, [key]: value }))}
                  onReset={() => setPreview(defaults(draft))} />
              </div>
            </div>
          </TabsContent>
          <TabsContent value="json" asChild>
            <label className="template-json-label">
              <span>{t("JSON 配置")}</span>
              <TemplateJsonEditor value={json} onChange={setJson} />
            </label>
          </TabsContent>
          </Tabs>
          {!!workspace && templateBound && !!changes.length && (
            <details className="template-impact">
              <summary>{t("与当前工作区模板的差异")} · {changes.length}</summary>
              <ul>
                {changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </details>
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
      <TemplateMigrationDialog session={migrationSession} source={active}/>
    </>
  );
}
