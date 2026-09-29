import { decodeAnalysis } from "./analysis-wire";
import {
  parseTemplate,
  templateKey,
} from "../features/templates/template-model";
import {
  nativeStatistics,
  previewStatistics,
} from "../features/statistics/statistics-adapter";
import { invoke, isTauri } from "@tauri-apps/api/core";
import config from "../../config/defaults.json";
import type { CheckFile, CheckReport } from "../features/checks/checks-session";
import template from "../../config/templates/wake-word.json";
import type {
  AppConfig,
  DesktopClient,
  LabelDocument,
  Opened,
  Template,
} from "./contracts";

export const native = isTauri();
const nativeClient: DesktopClient = {
  revealFile: (fileId) => invoke("reveal_file", { fileId }),
  previewLabels: (fileId) => invoke("preview_labels", { fileId }),
  listTemplates: () => invoke("list_templates"),
  deleteTemplate: (reference) => invoke("delete_template", { reference }),
  saveTemplate: (value, expectedRevision) =>
    invoke("save_template", { value, expectedRevision }),
  activateTemplate: (workspace, fileIds, template) =>
    invoke("activate_template", {
      workspace,
      fileIds,
      template: template ?? null,
    }),
  audioDevices: (rescan) => invoke("audio_devices", { rescan }),
  selectAudioDevice: (id) => invoke("select_audio_device", { id }),
  bootstrap: () => invoke("bootstrap"),
  importLocal: (paths) => invoke("import_local", { paths }),
  removeLocal: (fileId) => invoke("remove_local", { fileId }),
  openAudio: (fileId) => invoke("open_audio", { fileId }),
  saveLabels: (fileId, expectedRevision, rows, template) =>
    invoke("save_labels", { fileId, expectedRevision, rows, template }),
  play: (fileId, start, end, channels) =>
    invoke("play_audio", { fileId, start, end, channels }),
  stop: () => invoke("stop_audio"),
  playback: () => invoke("playback_status"),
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
export const checkFile: CheckFile = async (fileId, template, options) => {
  if (native) return invoke("check_annotations", { fileId, template, options });
  const doc = documents.get(fileId);
  const report: CheckReport = { revision: doc?.revision ?? "0", rows: doc?.rows.length ?? 0, issues: [], issueCount: 0, errors: 0, warnings: 0 };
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
      rows: documents.get(`demo-${demoBatch}-${i}`)?.rows.length ?? 0,
      duration: 8,
      error: null,
    },
  }));
let demoFiles = makeDemoFiles();
const initialTemplate = parseTemplate(template);
let activeTemplate = initialTemplate;
const previewTemplates: Template[] = [initialTemplate];
const templateRevisions = new Map<string, number>();
const previewBindings = new Map<string, Template>();
const demo: DesktopClient = {
  revealFile: async () => { throw new Error("请在桌面应用中打开文件所在位置"); },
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
  deleteTemplate: async (reference) => {
    const index = previewTemplates.findIndex(
      (t) => t.id === reference.id && t.revision === reference.revision,
    );
    if (index < 0) throw new Error("模板修订不存在，请重新加载模板库");
    const target = previewTemplates[index];
    if (
      [initialTemplate, activeTemplate, ...previewBindings.values()].some(
        (t) => templateKey(t) === templateKey(target),
      ) ||
      previewTemplates.length <= 1
    )
      throw new Error("模板修订正在使用，请先为相关工作区选择其他修订");
    templateRevisions.set(
      target.id,
      Math.max(templateRevisions.get(target.id) ?? 0, target.revision ?? 1),
    );
    previewTemplates.splice(index, 1);
    return structuredClone(previewTemplates);
  },
  activateTemplate: async (workspace, _files, reference) => {
    const next = reference
      ? previewTemplates.find(
          (t) => t.id === reference.id && t.revision === reference.revision,
        )
      : (previewBindings.get(workspace) ?? initialTemplate);
    if (!next) throw new Error("模板修订不存在");
    if (reference) previewBindings.set(workspace, next);
    activeTemplate = next;
    return structuredClone(next);
  },
  audioDevices: async () => ({ devices: [], selected: null }),
  selectAudioDevice: async () => {
    throw new Error("浏览器演示不支持音频设备选择");
  },
  retainLocal: async () => {},
  bootstrap: async () => ({
    platform: "browser",
    config: config as AppConfig,
    template: initialTemplate,
    configPath: "桌面应用的系统配置目录/settings.json",
    templatePath: "桌面应用的系统配置目录/templates.json",
    logPath: "桌面应用的系统日志目录",
    warnings: [],
    agentAvailable: false,
    taskSourceAvailable: false,
  }),
  importLocal: async () => {
    demoBatch++;
    demoFiles = makeDemoFiles();
    return demoFiles;
  },
  removeLocal: async (id) => {
    demoFiles = demoFiles.filter((f) => f.id !== id);
    return demoFiles;
  },
  openAudio: async (fileId) => {
    const peaks = Array.from({ length: 1000 }, (_, i) => {
      const x = i / 1000;
      const envelope =
        0.035 +
        0.65 * Math.exp(-(((x - 0.26) / 0.09) ** 2)) +
        0.5 * Math.exp(-(((x - 0.65) / 0.13) ** 2));
      const amplitude =
        envelope * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.713)));
      return [-amplitude * 0.9, amplitude];
    });
    const document = documents.get(fileId) ?? {
      fields: [
        "start_sec",
        "end_sec",
        "duration_sec",
        ...activeTemplate.fields.map((f) => f.key),
      ],
      rows: [],
      revision: "preview-0",
    };
    return {
      audio: {
        sampleRate: 48000,
        channels: 1,
        frameCount: 384000,
        duration: 8,
        peaks,
      },
      document,
      documentError: null,
    } satisfies Opened;
  },
  saveLabels: async (fileId, expectedRevision, rows, reference) => {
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
      fields: [
        "start_sec",
        "end_sec",
        "duration_sec",
        ...activeTemplate.fields.map((f) => f.key),
        ...(previous?.fields.filter(
          (f) =>
            ![
              "start_sec",
              "end_sec",
              "duration_sec",
              ...activeTemplate.fields.map((v) => v.key),
            ].includes(f),
        ) ?? []),
      ],
      rows: structuredClone(rows),
      revision: `preview-${++previewRevision}`,
    };
    documents.set(fileId, document);
    return { document, warnings: ["演示模式：仅保存在本页会话中，未写入文件"] };
  },
  play: async () => {
    throw new Error(
      "演示模式没有音频输出；请通过 npm run desktop 启动原生应用试听",
    );
  },
  stop: async () => {},
  playback: async () => ({ playing: false, position: 0, error: null }),
  saveConfig: async (value) => {
    if ((value.annotation?.format ?? "txt") !== "txt" || value.annotation?.directory) throw new Error("浏览器演示不支持标注文件格式与保存目录，请在桌面应用中设置");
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
export function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error)
    return String(error.message);
  return String(error);
}

export const statisticsAdapter = native
  ? nativeStatistics
  : previewStatistics(
      documents,
      template.fields.map((f) => f.key),
      () => activeTemplate,
    );
