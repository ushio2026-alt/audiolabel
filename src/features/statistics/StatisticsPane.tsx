import { open } from "@tauri-apps/plugin-dialog";
import { client, native } from "../../lib/desktop";
import { notify } from "../notifications/notifications";
import { DateRangeFilter, dateWindow } from "../../components/ui/date-range";
import { ChoicePicker } from "../../components/ui/choice-picker";
import { templateRef, displayField, multiValues, orderedFields } from "../templates/template-model";
import {
  useId,
  useRef,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Maximize2, RefreshCw, Plus, X, Bookmark, Trash2 } from "lucide-react";
import { Combobox } from "../../components/ui/combobox";
import { conditionInput } from "./condition-input";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  IconButton,
  Input,
  Select,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "../../components/ui/controls";
import { Dropdown } from "../../components/ui/Dropdown";
import { StatisticsChart } from "./StatisticsChart";
import type { ChartMetric, DisplayMode } from "./chart-model";
import { Spinner } from "../../components/ui/spinner";
import { t, useLocale } from "../../lib/i18n";
import type { Template } from "../../lib/contracts";
import type { WorkspaceTab } from "../session/workspace-session";
import { statisticsAdapter, errorText } from "../../lib/desktop";
import {
  StatisticsSession,
  type StatisticsGroup,
  type StatisticsMatch,
  type StatisticsQuery,
  type StatisticsReport,
} from "./statistics-session";
import {
  readPresets,
  resolvePreset,
  bindPreset,
  writePresets,
  type StatisticsPreset,
} from "./statistics-presets";

export function StatisticsPane({
  enabled,
  paused=false,
  reloadVersion,
  tab,
  template,
  activeId,
  version,
  maxFiles,
  maxGroupFields,
  dirty,
  exportSettings,
  onMatch,
}: {
  enabled: boolean;
  paused?: boolean;
  reloadVersion: number;
  tab?: WorkspaceTab;
  template: Template;
  activeId?: string;
  version: number;
  maxFiles: number;
  maxGroupFields: number;
  dirty: boolean;
  exportSettings?: import("../../lib/contracts").AppConfig["annotationExport"];
  onMatch: (value: StatisticsMatch) => void;
}) {
  useLocale();
  const templateFields = orderedFields(template);
  const conditionId = useId();
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const [metric, setMetric] = useState<ChartMetric>("rows");
  const displayOptions = (["pie", "donut", "column", "table"] as const).map(
    (value) => ({
      value,
      label: t(
        { pie: "饼图", donut: "环形图", column: "柱状图", table: "表格" }[
          value
        ],
      ),
    }),
  );
  const changeMode = (value: string) => {
    if (
      value === "pie" ||
      value === "donut" ||
      value === "column" ||
      value === "table"
    )
      setMode(value);
  };
  const lastReload = useRef<string | undefined>(undefined);
  const session = useMemo(() => new StatisticsSession(statisticsAdapter), []);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [scope, setScope] = useState("workspace");
  const [queryDraft, setQueryDraft] = useState(() => bindPreset({
    id: "active", name: "active",
    query: {fields: [templateFields[0]?.key ?? "wake_word"], conditions: []},
  }, template));
  const resolvedQuery = useMemo(() => resolvePreset(queryDraft, template), [queryDraft, template]);
  const query = resolvedQuery.query;
  const queryUnavailable = !!resolvedQuery.unavailableFields?.length;
  const unavailableMessage = "统计方案中的字段已删除或替换，请移除失效字段或选择其他方案";
  const setQuery = (update: StatisticsQuery | ((current: StatisticsQuery) => StatisticsQuery)) => {
    setQueryDraft(previous => {
      const resolved = resolvePreset(previous, template);
      const next = typeof update === "function" ? update(resolved.query) : update;
      return bindPreset({...resolved, query: next}, template);
    });
  };
  const [mode, setMode] = useState<DisplayMode>("pie"),
    [expanded, setExpanded] = useState(false);
  const [presetsAvailable, setPresetsAvailable] = useState(false);
  const [presets, setPresets] = useState<StatisticsPreset[]>([]),
    [presetId, setPresetId] = useState("");
  const [localError, setLocalError] = useState(""),
    [saveOpen, setSaveOpen] = useState(false),
    [name, setName] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<StatisticsGroup>();
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, string[]>>({});
  const [draftCondition, setDraftCondition] = useState({
    field: templateFields[0]?.key ?? "wake_word",
    kind: "value",
    value: conditionInput(templateFields[0]).initialValue,
  });
  useEffect(() => {
    try {
      setPresets(readPresets(template.id, template));
      setPresetsAvailable(true);
    } catch (e) {
      setPresetsAvailable(false);
      setLocalError(errorText(e));
    }
  }, [enabled, template]);
  const previousTemplate=useRef(template);
  useEffect(() => {
    const previous=previousTemplate.current;previousTemplate.current=template;
    if(previous===template)return;
    const keys=new Map(template.fields.map(f=>[f.identity??f.key,f.key]));
    const resolve=(key:string)=>keys.get(previous.fields.find(f=>f.key===key)?.identity??key)??templateFields[0]?.key??key;
    setDraftCondition(current=>({...current,field:resolve(current.field)}));
    setSelectedGroup(undefined);setDiscovered([]);setFieldValues({});
  }, [template]);
  const fileScope = tab?.files.map(file => file.id).join("\0");
  useEffect(() => () => session.dispose(), [session]);
  useEffect(() => {
    session.setActive(enabled);
  }, [session, enabled]);
  useEffect(() => {
    if (!tab || paused || queryUnavailable) {
      session.stop();
      setSelectedGroup(undefined);
      setDiscovered([]);
      setFieldValues({});
      return;
    }
    const files =
      scope === "file" ? tab.files.filter((f) => f.id === activeId) : tab.files;
    const reloadKey = `${tab.id}:${tab.revision}:${reloadVersion}`;
    const refresh =
      lastReload.current !== undefined && lastReload.current !== reloadKey;
    lastReload.current = reloadKey;
    session.request(
      {
        key: `${tab.id}:${scope}:${scope === "file" ? (activeId ?? "") : ""}`,
        files,
        maxFiles,
        maxGroupFields,
      },
      query,
      refresh,
    );
    setSelectedGroup(undefined);
    return () => session.stop();
    // IDs, committed-document version and query are the only computation inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    session,
    tab?.id,
    tab?.revision,
    reloadVersion,
    fileScope,
    scope,
    scope === "file" ? activeId : undefined,
    version,
    maxFiles,
    maxGroupFields,
    paused,
    queryUnavailable,
    query,
  ]);
  useEffect(() => {
    if (enabled && state.report) {
      setDiscovered(state.report.availableFields);
      setFieldValues(state.report.fieldValues);
    } else if (!enabled) {
      setFieldValues({});
      setDiscovered([]);
      setSelectedGroup(undefined);
    }
  }, [state.report, enabled]);
  if (!enabled) return null;
  if (!tab)
    return <div className="empty-state">{t("打开工作区后查看统计")}</div>;
  const fields = [
    ...new Set([
      ...templateFields.map((f) => f.key),
      ...discovered,
      ...query.fields,
      ...query.conditions.map((c) => c.field),
    ]),
  ];
  const draftInput = conditionInput(
    template.fields.find((f) => f.key === draftCondition.field),
    Object.hasOwn(fieldValues, draftCondition.field)
      ? fieldValues[draftCondition.field]
      : [],
  );
  const multiCondition =
    template.fields.find((f) => f.key === draftCondition.field)?.kind ===
    "multiselect";
  const fieldName = (key: string) =>
    t(template.fields.find((f) => f.key === key)?.label ?? key);
  const valueName = (key: string, value: string | null) => {
    if (value === null) return t("缺少字段");
    if (value === "") return t("空值");
    const field = template.fields.find((f) => f.key === key);
    if (field?.kind === "boolean" || field?.kind === "tristate") {
      if (value === "yes") return t("是");
      if (value === "no") return t("否");
    }
    if (field?.kind === "multiselect") return displayField(field, value);
    const label = field?.options?.find((o) => o.value === value)?.label;
    return label ? t(label) : value;
  };
  const groupName = (group: StatisticsGroup) =>
    query.fields.map((f, i) => valueName(f, group.values[i])).join(" / ");
  const chooseGroup = (group: StatisticsGroup) => {
    setSelectedGroup(group);
    onMatch({
      workspaceId: tab.id,
      fileIds: group.fileIds,
      conditions: [
        ...query.conditions,
        ...query.fields.map((field, i) => ({
          field,
          value: group.values[i],
          ...(template.fields.find((f) => f.key === field)?.kind ===
            "multiselect" && group.values[i]?.startsWith("[")
            ? { operator: "setEquals" as const }
            : {}),
        })),
      ],
    });
  };
  function savePreset() {
    if (!name.trim()) return;
    try {
      const next = [
        ...presets,
        {
          id: crypto.randomUUID(),
          name: name.trim(),
          query: structuredClone(query),
        },
      ];
      writePresets(next, template.id, template);
      setPresets(readPresets(template.id, template));
      setPresetId(next.at(-1)!.id);
      setSaveOpen(false);
      setLocalError("");
    } catch (e) {
      setLocalError(errorText(e));
    }
  }
  const refresh = () => {
    setSelectedGroup(undefined);
    if (!queryUnavailable) session.refresh();
  };
  const report = queryUnavailable ? undefined : state.report;
  const usable = state.phase === "ready" && !state.stale;
  const exportFiltered = async () => {
    if (exportLock.current || dirty || paused || !usable || !report?.files || report.issueCount || !client.exportAnnotations) return;
    exportLock.current = true; setExporting(true);
    // Capture the verified report/query before an async directory picker or workspace change.
    const fileIds = [...new Set(report.groups.flatMap(group => group.fileIds))];
    const exportQuery = structuredClone(query);
    try {
      let destination = exportSettings?.directory ?? undefined;
      if (!destination) {
        const chosen = await open({ directory: true, multiple: false, title: t("标注导出目录") });
        if (typeof chosen !== "string") return;
        destination = chosen;
      }
      const result = await client.exportAnnotations(fileIds, exportQuery, templateRef(template), destination);
      notify("success", t("已复制 {0} 份标注文件（{1} 个副本）到 {2}", [result.files, result.copies, result.path]));
    } catch (error) { notify("error", errorText(error)); }
    finally { exportLock.current = false; setExporting(false); }
  };
  const results = (large = false) =>
    report && (
      <StatisticsResults
        key={`${JSON.stringify(query)}:${mode}:${large}`}
        report={report}
        mode={mode}
        metric={metric}
        onMetricChange={setMetric}
        selected={selectedGroup}
        onViewAll={() => setMode("table")}
        name={groupName}
        onChoose={chooseGroup}
        disabled={!usable}
      />
    );
  return (
    <section className="statistics-pane" aria-label={t("标注统计")}>
      <label
        className="statistics-label statistics-scope-label"
        htmlFor={`${conditionId}-scope`}
      >
        {t("统计范围")}
      </label>
      <div className="statistics-toolbar">
        <Select
          id={`${conditionId}-scope`}
          label={t("统计范围")}
          value={scope}
          onChange={setScope}
          options={[
            { value: "workspace", label: t("当前工作区") },
            { value: "file", label: t("当前文件") },
          ]}
        />
        <IconButton label={t("刷新统计")} onClick={refresh}>
          <RefreshCw size={16} />
        </IconButton>
        <IconButton
          label={t("放大统计")}
          onClick={() => setExpanded(true)}
          disabled={!report}
        >
          <Maximize2 size={16} />
        </IconButton>
      </div>
      <div className="statistics-scroll">
        <div className="statistics-toolbar statistics-date-export">
          <DateRangeFilter value={query.dates} onChange={dates => setQuery(q => ({ ...q, dates, dateRange: dateWindow(dates) }))} />
          <Button size="small" variant="outline" disabled={!native || !usable || !report?.files || !!report.issueCount || exporting || paused || dirty} onClick={() => void exportFiltered()}>{t(exporting ? "正在复制标注…" : "导出筛选标注")}</Button>
        </div>
        <p className="statistics-scope">{t("按当前日期和字段条件复制整份标注文件，原文件保留。")}</p>
        {scope === "file" && <p className="statistics-scope">
          {tab.files.find((f) => f.id === activeId)?.name ?? t("没有当前文件")}
        </p>}
        <label className="statistics-label" htmlFor={`${conditionId}-preset`}>
          {t("常用统计")}
        </label>
        <div className="statistics-toolbar">
          <Select
            id={`${conditionId}-preset`}
            label={t("常用统计")}
            value={presetId}
            onChange={(id) => {
              setPresetId(id);
              const p = presets.find((p) => p.id === id);
              if (p) {
                if (p.unavailableFields?.length) {
                  setLocalError(unavailableMessage);
                  return;
                }
                setQueryDraft(bindPreset(structuredClone(p), template));
                setLocalError("");
              }
            }}
            options={[
              { value: "", label: t("自定义统计") },
              ...presets.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <IconButton
            label={t("保存统计方案")}
            disabled={!presetsAvailable || queryUnavailable}
            onClick={() => {
              setName("");
              setSaveOpen(true);
            }}
          >
            <Bookmark size={15} />
          </IconButton>
          {presetId && (
            <IconButton
              label={t("删除统计方案")}
              onClick={() => {
                try {
                  const next = presets.filter((p) => p.id !== presetId);
                  writePresets(next, template.id, template);
                  setPresets(next);
                  setPresetId("");
                } catch (e) {
                  setLocalError(errorText(e));
                }
              }}
            >
              <Trash2 size={15} />
            </IconButton>
          )}
        </div>
        <div className="statistics-fields">
          <span className="statistics-label">{t("分组字段")}</span>
          {query.fields.map((field) =>
            query.fields.length === 1 ? (
              <span className="statistics-field-chip" key={field}>
                {fieldName(field)}
              </span>
            ) : (
              <Button
                key={field}
                variant="outline"
                size="small"
                className="statistics-field-chip"
                onClick={() => {
                  setPresetId("");
                  setQuery((q) => ({
                    ...q,
                    fields: q.fields.filter((f) => f !== field),
                  }));
                }}
              >
                {fieldName(field)}
                <X size={12} />
              </Button>
            ),
          )}
          <Dropdown
            label={t("添加分组字段")}
            icon={<Plus size={15} />}
            disabled={query.fields.length >= maxGroupFields}
            items={fields
              .filter((f) => !query.fields.includes(f))
              .map((field) => ({
                label: fieldName(field),
                action: () => {
                  setPresetId("");
                  setQuery((q) => ({ ...q, fields: [...q.fields, field] }));
                },
              }))}
          />
        </div>
        <details className="statistics-conditions">
          <summary>
            {t("筛选条件（全部满足）")}{" "}
            <span
              className="statistics-condition-count"
              data-active={query.conditions.length > 0}
            >
              {query.conditions.length}
            </span>
          </summary>
          {query.conditions.map((c, i) => (
            <div className="statistics-condition" key={i}>
              <span>
                {fieldName(c.field)}{" "}
                {c.operator === "containsAny"
                  ? "包含任意"
                  : c.operator === "containsAll"
                    ? "包含全部"
                    : "="}{" "}
                {valueName(c.field, c.value)}
              </span>
              <IconButton
                label={t("删除条件 {0}", [i + 1])}
                onClick={() => {
                  setPresetId("");
                  setQuery((q) => ({
                    ...q,
                    conditions: q.conditions.filter((_, j) => i !== j),
                  }));
                }}
              >
                <X size={14} />
              </IconButton>
            </div>
          ))}
          <div className="statistics-condition-editor">
            <div className="statistics-condition-fields">
              <div className="statistics-labeled-control">
                <label
                  className="statistics-label"
                  htmlFor={`${conditionId}-field`}
                >
                  {t("条件字段")}
                </label>
                <Select
                  id={`${conditionId}-field`}
                  label={t("条件字段")}
                  value={draftCondition.field}
                  onChange={(field) =>
                    setDraftCondition((d) => ({
                      ...d,
                      field,
                      kind: "value",
                      value:
                        template.fields.find((f) => f.key === field)?.kind ===
                        "multiselect"
                          ? "[]"
                          : conditionInput(
                              template.fields.find((f) => f.key === field),
                            ).initialValue,
                    }))
                  }
                  options={fields.map((f) => ({
                    value: f,
                    label: fieldName(f),
                  }))}
                />
              </div>
              <div className="statistics-labeled-control">
                <label
                  className="statistics-label"
                  htmlFor={`${conditionId}-kind`}
                >
                  {t("条件类型")}
                </label>
                <Select
                  id={`${conditionId}-kind`}
                  label={t("条件类型")}
                  value={draftCondition.kind}
                  onChange={(kind) =>
                    setDraftCondition((d) => ({ ...d, kind }))
                  }
                  options={[
                    {
                      value: "value",
                      label: multiCondition ? "完整组合相同" : t("等于指定值"),
                    },
                    ...(multiCondition
                      ? [
                          { value: "containsAny", label: "包含任意选项" },
                          { value: "containsAll", label: "包含全部选项" },
                        ]
                      : []),
                    { value: "empty", label: t("空值") },
                    { value: "missing", label: t("缺少字段") },
                  ]}
                />
              </div>
            </div>
            <div className="statistics-condition-value-row">
              {!["empty", "missing"].includes(draftCondition.kind) && (
                <div className="statistics-condition-value statistics-labeled-control">
                  <label className="statistics-label" htmlFor={conditionId}>
                    {t("条件值")}
                  </label>
                  {multiCondition ? (
                    <ChoicePicker
                      label="条件值"
                      options={draftInput.options}
                      values={multiValues(draftCondition.value)}
                      multiple
                      onChange={(v) =>
                        setDraftCondition((d) => ({
                          ...d,
                          value: JSON.stringify(v),
                        }))
                      }
                    />
                  ) : draftInput.options.length ? (
                    <Select
                      id={conditionId}
                      label={t("条件值")}
                      value={draftCondition.value}
                      onChange={(value) =>
                        setDraftCondition((d) => ({ ...d, value }))
                      }
                      options={draftInput.options.map((o) => ({
                        value: o.value,
                        label: t(o.label),
                      }))}
                    />
                  ) : (
                    <Combobox
                      id={conditionId}
                      label={t("条件值")}
                      placeholder={t("输入或选择值")}
                      value={draftCondition.value}
                      maxLength={2000}
                      onChange={(value) =>
                        setDraftCondition((d) => ({ ...d, value }))
                      }
                      suggestions={draftInput.suggestions}
                    />
                  )}
                </div>
              )}
              <Button
                variant="outline"
                size="small"
                disabled={
                  query.conditions.length >= 12 ||
                  (draftCondition.kind === "value" && !draftCondition.value)
                }
                onClick={() => {
                  setPresetId("");
                  setQuery((q) => ({
                    ...q,
                    conditions: [
                      ...q.conditions,
                      {
                        field: draftCondition.field,
                        ...(multiCondition &&
                        !["empty", "missing"].includes(draftCondition.kind)
                          ? {
                              operator:
                                draftCondition.kind === "containsAny"
                                  ? ("containsAny" as const)
                                  : draftCondition.kind === "containsAll"
                                    ? ("containsAll" as const)
                                    : ("setEquals" as const),
                            }
                          : {}),
                        value:
                          draftCondition.kind === "missing"
                            ? null
                            : draftCondition.kind === "empty"
                              ? ""
                              : draftCondition.value,
                      },
                    ],
                  }));
                }}
              >
                {t("添加条件")}
              </Button>
            </div>
          </div>
        </details>
        {(localError || queryUnavailable) && (
          <p className="statistics-error" role="alert">
            {t(queryUnavailable ? unavailableMessage : localError)}
          </p>
        )}
        {queryUnavailable && (
          <Button size="small" variant="outline" onClick={() => {
            setQueryDraft(bindPreset({id: "active", name: "active", query: {
              fields: [templateFields[0].key], conditions: [],
            }}, template));
            setPresetId("");
            setLocalError("");
          }}>
            {t("重置统计字段")}
          </Button>
        )}
        <div className="statistics-status" role="status" aria-live="polite">
          {state.phase === "queued" && (
            <span>
              <Spinner /> {t("等待后台任务调度")}
            </span>
          )}
          {state.phase === "ready" && !report && (
            <span>
              <Spinner /> {t("正在读取统计结果")}
            </span>
          )}
          {state.phase === "running" && (
            <span>
              <Spinner />{" "}
              {t("正在统计 {0} / {1} 个文件", [state.scanned, state.total])}
            </span>
          )}
          {state.error && <p className="statistics-error">{t(state.error)}</p>}
          {state.stale && report && <p className="feedback-text" data-tone="warning">{t("显示上次结果，等待刷新成功")}</p>}
          {report && (
            <p className="statistics-summary">
              {t("{0} 条标注 · {1} 个文件", [report.rows, report.files])}
            </p>
          )}
        </div>
        {dirty && (
          <p className="statistics-note feedback-text" data-tone="warning">{t("未保存的编辑不计入统计")}</p>
        )}
        <div className="statistics-metric-toolbar">
          <label
            className="statistics-label"
            htmlFor={`${conditionId}-sidebar-display`}
          >
            {t("统计显示方式")}
          </label>
          <Select
            id={`${conditionId}-sidebar-display`}
            label={t("统计显示方式")}
            value={mode}
            onChange={changeMode}
            options={displayOptions}
          />
        </div>
        {results()}
        {selectedGroup && usable && (
          <Button
            variant="outline"
            size="small"
            disabled={
              query.conditions.filter((c) => !query.fields.includes(c.field))
                .length +
                query.fields.length >
              12
            }
            onClick={() => {
              setQuery((q) => ({
                ...q,
                conditions: [
                  ...q.conditions.filter((c) => !q.fields.includes(c.field)),
                  ...q.fields.map((field, i) => ({
                    field,
                    value: selectedGroup.values[i],
                    ...(template.fields.find((f) => f.key === field)?.kind ===
                      "multiselect" && selectedGroup.values[i]?.startsWith("[")
                      ? { operator: "setEquals" as const }
                      : {}),
                  })),
                ],
              }));
              setPresetId("");
            }}
          >
            {t("以此组合筛选统计")}
          </Button>
        )}
        {report && report.issueCount > 0 && (
          <details className="statistics-issues">
            <summary>
              {t("统计不完整：{0} 个文件读取失败", [report.issueCount])}
            </summary>
            {report.issues.map((issue) => (
              <p key={issue.fileId}>
                {tab.files.find((f) => f.id === issue.fileId)?.name ??
                  issue.fileId}
                ：{t(issue.message)}
              </p>
            ))}
            {report.issueCount > 100 && <p>{t("仅显示前 100 个错误")}</p>}
          </details>
        )}
        <p className="statistics-note">
          {t("按已保存标注统计；文件数在各组之间可能重复。")}
        </p>
      </div>
      <Dialog
        open={expanded}
        onClose={() => setExpanded(false)}
        title={t("标注统计")}
        description={`${tab.name} · ${query.fields.map(fieldName).join(" / ")}`}
        wide
        className="statistics-dialog"
      >
        <div className="statistics-toolbar statistics-display-toolbar">
          <label
            className="statistics-label"
            htmlFor={`${conditionId}-display`}
          >
            {t("统计显示方式")}
          </label>
          <Select
            id={`${conditionId}-display`}
            label={t("统计显示方式")}
            value={mode}
            onChange={changeMode}
            options={displayOptions}
          />
          <IconButton label={t("刷新统计")} onClick={refresh}>
            <RefreshCw size={16} />
          </IconButton>
        </div>
        {state.phase === "running" && (
          <p role="status">
            {t("正在统计 {0} / {1} 个文件", [state.scanned, state.total])}
          </p>
        )}
        {state.error && (
          <p role="alert" className="statistics-error">
            {t(state.error)}
          </p>
        )}
        {report && report.issueCount > 0 && (
          <p className="statistics-error">
            {t("统计不完整：{0} 个文件读取失败", [report.issueCount])}
          </p>
        )}
        {results(true)}
      </Dialog>
      <Dialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title={t("保存统计方案")}
        description={t("保存分组字段和筛选条件，最多 20 个。")}
        footer={
          <Button onClick={savePreset} disabled={!name.trim()}>
            {t("保存")}
          </Button>
        }
      >
        <Input
          aria-label={t("方案名称")}
          placeholder={t("方案名称")}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        {(localError || queryUnavailable) && (
          <p role="alert" className="statistics-error">
            {t(queryUnavailable ? unavailableMessage : localError)}
          </p>
        )}
      </Dialog>
    </section>
  );
}
function StatisticsResults({
  report,
  mode,
  name,
  onChoose,
  disabled,
  metric,
  onMetricChange,
  selected,
  onViewAll,
}: {
  metric: ChartMetric;
  onMetricChange: (metric: ChartMetric) => void;
  selected?: StatisticsGroup;
  onViewAll: () => void;
  report: StatisticsReport;
  mode: DisplayMode;
  name: (g: StatisticsGroup) => string;
  onChoose: (g: StatisticsGroup) => void;
  disabled: boolean;
}) {
  const metricId = useId();
  const [page, setPage] = useState(0);
  const size = 50;
  const pages = Math.max(1, Math.ceil(report.groups.length / size));
  useEffect(() => setPage((p) => Math.min(p, pages - 1)), [pages]);
  const ordered = useMemo(
    () =>
      metric === "files"
        ? [...report.groups].sort((a, b) => b.fileIds.length - a.fileIds.length)
        : report.groups,
    [report.groups, metric],
  );
  const shown = ordered.slice(page * size, (page + 1) * size);
  if (!report.groups.length)
    return (
      <div className="empty-state compact">{t("没有符合条件的已保存标注")}</div>
    );
  return (
    <div className="statistics-results">
      {mode !== "table" ? (
        <>
          <div className="statistics-metric-toolbar">
            <label className="statistics-label" htmlFor={metricId}>
              {t("图表计数")}
            </label>
            <Select
              id={metricId}
              label={t("图表计数")}
              value={metric}
              onChange={(v) => {
                if (v === "rows" || v === "files") onMetricChange(v);
                setPage(0);
              }}
              options={[
                { value: "rows", label: t("标注条数") },
                { value: "files", label: t("文件数") },
              ]}
            />
          </div>
          <StatisticsChart
            groups={report.groups}
            mode={mode}
            metric={metric}
            name={name}
            selected={selected}
            disabled={disabled}
            onChoose={onChoose}
            onViewAll={onViewAll}
          />
        </>
      ) : (
        <div
          className="statistics-table-scroll"
          role="region"
          aria-label={t("统计结果表格")}
          tabIndex={0}
          onKeyDown={(event) => {
            if (
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              ["ArrowLeft", "ArrowRight"].includes(event.key)
            ) {
              event.stopPropagation();
            }
          }}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("组合")}</TableHead>
                <TableHead>{t("条数")}</TableHead>
                <TableHead>{t("文件数")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((g) => (
                <TableRow key={JSON.stringify(g.values)}>
                  <TableCell>
                    <Button
                      variant="ghost"
                      className="statistics-group"
                      disabled={disabled}
                      onClick={() => onChoose(g)}
                    >
                      {name(g)}
                    </Button>
                  </TableCell>
                  <TableCell>{g.rows}</TableCell>
                  <TableCell>{g.fileIds.length}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {mode === "table" && (
        <div className="statistics-pagination">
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
    </div>
  );
}
