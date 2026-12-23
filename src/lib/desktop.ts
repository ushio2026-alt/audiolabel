import { previewActivity } from "../features/workbench/activity-preview";
import { previewTemplateMigration } from "../features/templates/preview-template-migration";
import { decodeAnalysis } from "./analysis-wire";
import {
  parseTemplate,
  orderedFields,
  templateHeaders,
  templateKey,
  templateRef,
} from "../features/templates/template-model";
import {
  nativeStatistics,
  previewStatistics,
} from "../features/statistics/statistics-adapter";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import config from "../../config/defaults.json";
import type { CheckFile, CheckReport } from "../features/checks/checks-session";
import template from "../../config/templates/wake-word.json";
import type {
  AppConfig,
  AnnotationExportProgress,
  RepairBatchItem,
  RmsMeasurement,
  ImportProgress,
  FileItem,
  AnnotationActivity,
  DesktopClient,
  LabelDocument,
  Opened,
  Template,
} from "./contracts";

export const native = isTauri();
let rmsRequestId = 0;
let rmsFinished = Promise.resolve();
const nativeClient: DesktopClient = {
  planTemplateMigration: (workspace, fileIds, request) => invoke("plan_template_migration", { input: { workspace, fileIds, candidate: request.candidate ?? null, template: request.template ?? null, expectedRevision: request.expectedRevision, requestId:request.requestId??null } }),
  applyTemplateMigration: planId => invoke("apply_template_migration", { planId }),
  templateMigrationStatus: () => invoke("template_migration_status"),
  refreshTemplateWorkspace: workspace=>invoke("refresh_template_workspace",{workspace}),
  recoverTemplateMigration: () => invoke("recover_template_migration"),
  importStatusIcon: bytes => invoke("import_status_icon", bytes),
  readStatusIcon: async asset => new Uint8Array(await invoke<ArrayBuffer>("read_status_icon", { asset })),
  firstAvailableAudio: fileIds => invoke("first_available_audio", { fileIds }),
  latestAnnotated: fileIds => invoke("latest_annotated", { fileIds }),
  previewAnnotationFormat: (value, format, row) => invoke("preview_annotation_format", { value, format, row }),
  planAnnotationRepair: (fileId, template) => invoke("plan_annotation_repair", { fileId, template }),
  repairAnnotationBatch: async (entries, template, activeFileId, progress, signal) => {
    const requestId = crypto.randomUUID();
    const cancel = () => { void invoke("cancel_annotation_repair", { requestId }).catch(() => { /* Await final durable outcome; at most this bounded chunk can finish. */ }); };
    const onProgress = new Channel<RepairBatchItem[]>();
    onProgress.onmessage = items => {
      progress(items);
      // Retry on the initial native acknowledgement if abort raced registration.
      if (signal.aborted) cancel();
    };
    signal.addEventListener("abort", cancel);
    if (signal.aborted) cancel();
    try { return await invoke("repair_annotation_batch", { entries, template, activeFileId: activeFileId ?? null, requestId, onProgress }); }
    finally { signal.removeEventListener("abort", cancel); onProgress.onmessage = () => {}; }
  },
  repairAnnotationFormat: (fileId, template, expectedRevision, ordinal) => invoke("repair_annotation_format", { fileId, template, expectedRevision, ordinal }),
  revealFile: (fileId) => invoke("reveal_file", { fileId }),
  planAnnotationDeletion: fileId => invoke("plan_annotation_deletion", { fileId }),
  deleteAnnotationFile: (fileId, plan, ordinal) => invoke("delete_annotation_file", { fileId, ordinal, expectedPath: plan.path, expectedRevision: plan.revision }),
  previewLabels: (fileId) => invoke("preview_labels", { fileId }),
  listTemplates: () => invoke("list_templates"),
  templateUsage: () => invoke("template_usage"),
  templateWorkspaceDetails: token => invoke("template_workspace_details", { token }),
  deleteTemplate: (references, confirmation) => invoke("delete_template", {
    references: Array.isArray(references) ? references : [references],
    confirmation: confirmation ?? null,
  }),
  saveTemplate: (value, expectedRevision) =>
    invoke("save_template", { value, expectedRevision }),
  activateTemplate: (workspace, fileIds, template) =>
    invoke("activate_template", {
      workspace,
      fileIds,
      template: template ?? null,
    }),
  audioDevices: (rescan, host) => invoke("audio_devices", { rescan, host }),
  selectAudioDevice: (id) => invoke("select_audio_device", { id }),
  bootstrap: () => invoke("bootstrap"),
  readFileSummaries: (workspace, fileIds) => invoke("read_file_summaries", { workspace, fileIds }),
  importLocal: async (paths, onProgress) => {
    const channel = new Channel<ImportProgress>(onProgress);
    try { return (await invoke<FileItem[]>("import_local", { paths, onProgress: channel })).map(file => ({ ...file, summaryPending: !file.summary })); }
    finally { channel.onmessage = () => {}; }
  },
  exportWorkspaceAnnotations: async (workspace, scope, destination, onProgress) => {
    const channel = new Channel<AnnotationExportProgress>();
    channel.onmessage = onProgress;
    try { return await invoke("export_workspace_annotations", { workspace, scope, destination, onProgress: channel }); }
    finally { channel.onmessage = () => {}; }
  },
  removeLocal: (fileId) => invoke("remove_local", { fileId }),
  openAudio: (fileId) => invoke("open_audio", { fileId }),
  saveLabels: (fileId, expectedRevision, rows, template, action, ordinal) =>
    invoke("save_labels", { fileId, expectedRevision, rows, template, action, ordinal }),
  play: (fileId, start, end, channels) =>
    invoke("play_audio", { fileId, start, end, channels }),
  stop: () => invoke("stop_audio"),
  playback: () => invoke("playback_status"),
  measureRms: (generation, selection, channels, signal) => {
    // Finish cancellation before dispatching another scan on the same file.
    const measurement = rmsFinished.then(async () => {
      signal.throwIfAborted();
      const requestId = ++rmsRequestId;
      const cancel = () => { void invoke("cancel_rms", { requestId }).catch(() => {}); };
      const onStarted = new Channel<null>();
      onStarted.onmessage = () => { if (signal.aborted) cancel(); };
      signal.addEventListener("abort", cancel);
      try { return await invoke<RmsMeasurement>("measure_rms", { generation, selection, channels, requestId, onStarted }); }
      finally { signal.removeEventListener("abort", cancel); onStarted.onmessage = () => {}; }
    });
    rmsFinished = measurement.then(() => {}, () => {});
    return measurement;
  },
  measureSelectionPeak: (generation, selection) => invoke("measure_selection_peak", { generation, selection }),
  configurePlayback: (value) => invoke("configure_playback", { value }),
  saveConfig: (value) => invoke("save_configuration", { value }),
  cancelAnalysis: () => invoke("cancel_audio_analysis"),
  analyze: (fileId, start, end, pixels, spectral, fftSize = 4096, zeroPadding = 1) =>
    invoke<ArrayBuffer>("analyze_audio", { fileId, start, end, pixels, spectral, fftSize, zeroPadding }).then(decodeAnalysis),
  retainLocal: (fileIds, workspaces) =>
    invoke("retain_local", { fileIds, workspaces }),
};

// An explicit, session-only preview adapter. It never reads or writes user audio.
const documents = new Map<string, LabelDocument>();
const annotationDates = new Map<string, number>();
const activity: AnnotationActivity[] = [];
export const checkFile: CheckFile = async (fileId, template, options) => {
  if (native) return invoke("check_annotations", { fileId, template, options });
  const doc = documents.get(fileId);
  const report: CheckReport = { revision: doc?.revision ?? "0", rows: doc?.rows.length ?? 0, issues: [], issueCount: 0, errors: 0, warnings: 0 };
  if (options.templateFormat && doc) {
    const schemaMismatch = JSON.stringify(doc.fields) !== JSON.stringify(templateHeaders(activeTemplate));
    const needsDefaults = doc.rows.some(row => activeTemplate.fields.some(field => field.default !== "" && (row[field.key] ?? "") === ""));
    if (schemaMismatch || needsDefaults)
      report.issues.push({ row: null, severity: "warning", kind: "template-format", message: schemaMismatch ? "标注文件列集合或顺序与当前模板不一致" : "标注字段存在可按当前模板默认值补齐的空值" });
  }
  if (options.singleRecord && report.rows > 1)
    report.issues.push({ row: 1, severity: "warning", message: "标注文件包含多条记录，预期仅一条" });
  for (const [index, row] of (doc?.rows ?? []).entries()) {
    const length = Number(row.end_sec) - Number(row.start_sec);
    if (length < options.minDuration || length > options.maxDuration)
      report.issues.push({ row: index, severity: "warning", message: "标注时长超出检查范围，请确认是否合理" });
  }
  report.issueCount = report.warnings = report.issues.length;
  report.issues = report.issues.slice(0, options.maxIssues);
  return report;
};
let previewRevision = 0;
let demoBatch = 0;
const makeDemoFiles = () =>
  Array.from({ length: 8 }, (_, i) => ({
    id: `demo-${demoBatch}-${i}`,
    name: `wakeword_${String(i + 1).padStart(3, "0")}.wav`,
    path: `演示数据 / wakeword_${String(i + 1).padStart(3, "0")}.wav`,
    sourceId: "preview",
    summary: {
      annotationModifiedMs: annotationDates.get(`demo-${demoBatch}-${i}`) ?? null,
      rows: documents.get(`demo-${demoBatch}-${i}`)?.rows.length ?? 0,
      duration: 8,
      error: null,
    },
  }));
let demoFiles = makeDemoFiles();
const initialTemplate = parseTemplate(template);
let activeTemplate = initialTemplate;
let activeTemplateWorkspace: string | undefined;
const previewTemplates: Template[] = [initialTemplate];
const templateRevisions = new Map<string, number>();
const previewBindings = new Map<string, Template>();
const openWorkspaces = new Set<string>();
function previewTemplateUsage() {
  const bound = [...previewBindings];
  return {
    protected: bound.filter(([key]) => openWorkspaces.has(key)).map(([, value]) => templateRef(value)),
    bindings: bound.map(([, value]) => templateRef(value)),
    token: JSON.stringify(bound.map(([key, value]) => [key, templateKey(value), openWorkspaces.has(key)])),
  };
}
function recordDemoActivity(fileId: string, action: string, rows: number, changes?: import("./contracts").ActivityChanges, ordinal?: number) {
  if (documents.has(fileId)) annotationDates.set(fileId, Date.now()); else annotationDates.delete(fileId);
  const file = demoFiles.find(f => f.id === fileId);
  activity.unshift({ id: previewRevision, ordinal, fileId, fileName: file?.name ?? fileId, path: file?.path ?? fileId, time: new Date().toISOString(), action, rows, changes });
  activity.splice(1000);
  return [...activity];
}
const demoPeaks = Array.from({ length: 1000 }, (_, i) => {
  const x = i / 1000;
  const envelope =
    0.035 +
    0.65 * Math.exp(-(((x - 0.26) / 0.09) ** 2)) +
    0.5 * Math.exp(-(((x - 0.65) / 0.13) ** 2));
  const amplitude =
    envelope * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.713)));
  return [-amplitude * 0.9, amplitude];
});
const demoIcons = new Map<string, Uint8Array>();
let previewFile: string | undefined;
const demo: DesktopClient = {
  readFileSummaries: async (_workspace, ids) => demoFiles.filter(file => ids.includes(file.id)).map(file => ({ ...file, summary: { rows: documents.get(file.id)?.rows.length ?? 0, duration: 8, error: null, annotationModifiedMs: annotationDates.get(file.id) ?? null } })),
  ...previewTemplateMigration({templates:previewTemplates,bindings:previewBindings,revisions:templateRevisions,documents,config:config as AppConfig,active:()=>activeTemplate,activate:value=>{activeTemplate=value;},currentFile:()=>previewFile}),
  importStatusIcon: async bytes => {
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error("图标文件不能超过 15MB");
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)))].map(v => v.toString(16).padStart(2, "0")).join("");
    const ext = bytes[0] === 71 ? "gif" : "webm", asset = `${hash}.${ext}`;
    demoIcons.set(asset, bytes.slice()); return asset;
  },
  readStatusIcon: async asset => { const bytes = demoIcons.get(asset); if (!bytes) throw new Error("图标文件不存在"); return bytes; },
  latestAnnotated: async ids => activity.find(item => ids.includes(item.fileId) && documents.has(item.fileId))?.fileId ?? null,
  planAnnotationRepair: async (fileId, reference) => {
    if (templateKey(activeTemplate) !== `${reference.id}:${reference.revision}`) throw new Error("模板已切换");
    const doc = documents.get(fileId);
    if (!doc) throw new Error("标注文件不存在，无需转换");
    const targetFields = templateHeaders(activeTemplate);
    return { path: fileId + ".txt", format: "txt", revision: doc.revision, rows: doc.rows.length, currentFields: doc.fields, targetFields, removedFields: doc.fields.filter(f => !targetFields.includes(f)), addedFields: targetFields.filter(f => !doc.fields.includes(f)) };
  },
  repairAnnotationFormat: async (fileId, reference, expected, ordinal) => {
    if (templateKey(activeTemplate) !== `${reference.id}:${reference.revision}`) throw new Error("模板已切换");
    const current = documents.get(fileId);
    if (!current || current.revision !== expected) throw new Error("文件已变化，请重新检查");
    const fields = templateHeaders(activeTemplate);
    const defaults = new Map(activeTemplate.fields.map(field => [field.key, field.default]));
    const document = { fields, rows: current.rows.map(row => Object.fromEntries(fields.map(f => [f, row[f] || defaults.get(f) || ""]))), revision: `preview-${++previewRevision}` };
    documents.set(fileId, document);
    return { document, activity: recordDemoActivity(fileId, "修复为模板格式", document.rows.length, undefined, ordinal), warnings: ["演示模式：仅转换本页会话内容，未写入文件"], backup: "演示模式不创建磁盘备份" };
  },
  revealFile: async () => { throw new Error("请在桌面应用中打开文件所在位置"); },
  planAnnotationDeletion: async fileId => {
    const doc = documents.get(fileId), path = fileId + ".txt";
    return { path, name: path, exists: !!doc, bytes: doc ? new TextEncoder().encode(JSON.stringify(doc.rows)).length : 0, revision: doc?.revision ?? "" };
  },
  deleteAnnotationFile: async (fileId, plan, ordinal) => {
    const current = documents.get(fileId);
    if (plan.path !== fileId + ".txt" || !current || current.revision !== plan.revision) throw new Error("标注文件已变化或已删除，请重新读取后确认");
    documents.delete(fileId);
    return { document: { fields: templateHeaders(activeTemplate), rows: [], revision: "preview-0" }, activity: recordDemoActivity(fileId, "删除标注文件", 0, undefined, ordinal), warnings: ["演示模式：仅删除本页会话标注，未删除磁盘文件"] };
  },
  previewLabels: async () => {
    throw new Error("浏览器演示没有磁盘标注文件，请在桌面应用中预览");
  },
  listTemplates: async () => structuredClone(previewTemplates),
  saveTemplate: async (value, expectedRevision) => {
    const parsed = parseTemplate(value);
    const revision = Math.max(
      0,
      ...previewTemplates
        .filter((t) => t.id === parsed.id)
        .map((t) => t.revision ?? 1),
    );
    if (revision !== expectedRevision)
      throw new Error("模板已更新，请重新加载");
    if (previewTemplates.length >= 128)
      throw new Error("模板库已达到 128 个修订的上限");
    const saved = {
      ...parsed,
      revision: Math.max(revision, templateRevisions.get(parsed.id) ?? 0) + 1,
    };
    if (
      new TextEncoder().encode(JSON.stringify([...previewTemplates, saved]))
        .length >
      16 * 1024 * 1024
    )
      throw new Error("模板库超过 16 MiB");
    templateRevisions.set(saved.id, saved.revision);
    previewTemplates.push(saved);
    return structuredClone(saved);
  },
  templateUsage: async () => previewTemplateUsage(),
  templateWorkspaceDetails: async token => {
    if (token !== previewTemplateUsage().token) throw new Error("模板绑定已变化，请重新确认");
    return [...previewBindings].map(([key, item]) => {
      let paths: string[] = [];
      try {
        const value = JSON.parse(key);
        if (Array.isArray(value) && value.every(path => typeof path === "string")) paths = value;
      } catch { /* Legacy workspaces may have no recorded paths. */ }
      return { ...templateRef(item), paths: paths.slice(0, 8), total: paths.length,
        open: openWorkspaces.has(key), current: key === activeTemplateWorkspace };
    });
  },
  deleteTemplate: async (references, confirmation) => {
    const targets = Array.isArray(references) ? references : [references];
    const keys = new Set(targets.map(templateKey));
    const selected = previewTemplates.filter(item => keys.has(templateKey(item)));
    const usage = previewTemplateUsage();
    if (!targets.length || keys.size !== targets.length || selected.length !== targets.length)
      throw new Error("模板修订已变化，请重新加载模板库");
    if (usage.protected.some(item => keys.has(templateKey(item))))
      throw new Error("模板修订正在使用，请先为相关工作区选择其他修订");
    if (confirmation === undefined && usage.bindings.some(item => keys.has(templateKey(item))))
      throw new Error("模板修订正在使用，请先确认解除绑定");
    if (confirmation !== undefined && confirmation !== usage.token)
      throw new Error("模板绑定已变化，请重新确认");
    if (selected.length === previewTemplates.length) throw new Error("至少保留一个模板修订");
    for (const target of selected) {
      templateRevisions.set(target.id, Math.max(templateRevisions.get(target.id) ?? 0, target.revision ?? 1));
    }
    for (const [workspace, item] of previewBindings) {
      if (keys.has(templateKey(item))) previewBindings.delete(workspace);
    }
    const remaining = previewTemplates.filter(item => !keys.has(templateKey(item)));
    previewTemplates.splice(0, previewTemplates.length, ...remaining);
    return structuredClone(remaining);
  },
  activateTemplate: async (workspace, _files, reference) => {
    const next = reference
      ? previewTemplates.find(
          (t) => t.id === reference.id && t.revision === reference.revision,
        )
      : (previewBindings.get(workspace) ?? initialTemplate);
    if (!next) throw new Error("模板修订不存在");
    openWorkspaces.add(workspace);
    if (reference) previewBindings.set(workspace, next);
    activeTemplate = next;
    activeTemplateWorkspace = workspace;
    return { template: structuredClone(next), bound: previewBindings.has(workspace) };
  },
  audioDevices: async () => ({ devices: [], selected: null, hosts: [], selectedHost: null }),
  selectAudioDevice: async () => {
    throw new Error("浏览器演示不支持音频设备选择");
  },
  retainLocal: async (_files, workspaces) => {
    if (workspaces) for (const key of openWorkspaces) if (!workspaces.includes(key)) openWorkspaces.delete(key);
    if (workspaces && activeTemplateWorkspace && !workspaces.includes(activeTemplateWorkspace)) {
      activeTemplateWorkspace = undefined; activeTemplate = initialTemplate;
    }
  },
  bootstrap: async () => ({
    platform: "browser",
    activity: [...activity],
    config: config as AppConfig,
    template: initialTemplate,
    configPath: "桌面应用的系统配置目录/settings.json",
    templatePath: "桌面应用的系统配置目录/templates.json",
    logPath: "桌面应用的系统日志目录",
    warnings: [],
    agentAvailable: false,
    taskSourceAvailable: false,
  }),
  importLocal: async (_paths, onProgress) => {
    demoBatch++;
    demoFiles = makeDemoFiles();
    onProgress?.({ phase: "reading", completed: demoFiles.length, total: demoFiles.length, discovered: demoFiles.length });
    return demoFiles;
  },
  removeLocal: async (id) => {
    demoFiles = demoFiles.filter((f) => f.id !== id);
    return demoFiles;
  },
  openAudio: async (fileId) => {
    previewFile=fileId;
    const document = documents.get(fileId) ?? {
      fields: [
        "start_sec",
        "end_sec",
        "duration_sec",
        ...orderedFields(activeTemplate).map((f) => f.key),
      ],
      rows: [],
      revision: "preview-0",
    };
    return {
      annotationModifiedMs: annotationDates.get(fileId) ?? null,
      fileLevel: { generation: 0, peak: demoPeaks.reduce((max, [low, high]) => Math.max(max, -low, high), 0) },
      audio: {
        sampleRate: 48000,
        channels: 1,
        frameCount: 384000,
        duration: 8,
        peaks: demoPeaks,
      },
      document,
      documentError: null,
    } satisfies Opened;
  },
  saveLabels: async (fileId, expectedRevision, rows, reference, action = "保存标注", ordinal) => {
    if (
      reference &&
      templateKey(activeTemplate) !==
        templateKey({ ...activeTemplate, ...reference })
    )
      throw new Error("模板已切换，请重新打开标注");
    const previous = documents.get(fileId);
    if (previous && previous.revision !== expectedRevision)
      throw new Error("演示版本冲突");
    const document = {
      fields: [...new Set([...(previous?.fields ?? []), ...templateHeaders(activeTemplate)])],
      rows: structuredClone(rows),
      revision: `preview-${++previewRevision}`,
    };
    documents.set(fileId, document);
    return { document, activity: recordDemoActivity(fileId, action, rows.length, previewActivity(previous?.rows ?? [], document.rows, activeTemplate), ordinal), warnings: ["演示模式：仅保存在本页会话中，未写入文件"] };
  },
  play: async () => {
    throw new Error(
      "演示模式没有音频输出；请通过 npm run desktop 启动原生应用试听",
    );
  },
  stop: async () => {},
  playback: async () => ({ playing: false, position: 0, error: null }),
  saveConfig: async (value) => {
    if ((value.annotation?.format ?? "txt") !== "txt" || value.annotation?.directory || value.annotation?.saveDirectory || value.annotation?.readLocations?.some(location => location.directory || location.depth) || (value.annotation?.readLocations?.length ?? 1) !== 1) throw new Error("浏览器演示不支持标注文件格式与读取／保存目录，请在桌面应用中设置");
  },
  measureRms: async () => { throw new Error("请在桌面应用中打开音频以测量 RMS。"); },
  measureSelectionPeak: async (_generation, [start, end]) => {
    const first = Math.max(0, Math.ceil(start * 48000));
    const last = Math.min(384000, Math.ceil(end * 48000));
    if (first >= last) return null;
    return demoPeaks.slice(Math.floor(first / 384), Math.ceil(last / 384))
      .reduce((peak, [low, high]) => Math.max(peak, -low, high), 0);
  },
  configurePlayback: async () => {},
  analyze: async (fileId, start, end, pixels, spectral) => {
    if (spectral)
      throw new Error("浏览器演示没有真实 PCM；请在桌面应用导入 WAV 查看频谱");
    const opened = await demo.openAudio(fileId);
    const source = opened.audio.peaks.slice(
      Math.floor((start / 8) * 1000),
      Math.max(1, Math.ceil((end / 8) * 1000)),
    );
    const width = Math.min(source.length, Math.max(32, pixels));
    const peaks = Array.from({ length: width }, (_, i) =>
      source
        .slice(
          Math.floor((i * source.length) / width),
          Math.floor(((i + 1) * source.length) / width),
        )
        .reduce(
          ([lo, hi], p) => [Math.min(lo, p[0]), Math.max(hi, p[1])],
          [1, -1],
        ),
    );
    return { start, end, peaks, spectrum: null };
  },
};
export const client = native ? nativeClient : demo;
export { errorText } from "./errors";

export const statisticsAdapter = native
  ? nativeStatistics
  : previewStatistics(
      documents,
      orderedFields(parseTemplate(template)).map((f) => f.key),
      () => activeTemplate,
      id => annotationDates.get(id),
    );
