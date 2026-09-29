import { invoke, isTauri } from "@tauri-apps/api/core";
import config from "../../config/defaults.json";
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
  audioDevices: (rescan) => invoke("audio_devices", { rescan }),
  selectAudioDevice: (id) => invoke("select_audio_device", { id }),
  exportLabels: (fileId, expectedRevision, path) =>
    invoke("export_labels", { fileId, expectedRevision, path }),
  bootstrap: () => invoke("bootstrap"),
  importLocal: (paths) => invoke("import_local", { paths }),
  removeLocal: (fileId) => invoke("remove_local", { fileId }),
  openAudio: (fileId) => invoke("open_audio", { fileId }),
  saveLabels: (fileId, expectedRevision, rows) =>
    invoke("save_labels", { fileId, expectedRevision, rows }),
  play: (fileId, start, end, channels) =>
    invoke("play_audio", { fileId, start, end, channels }),
  stop: () => invoke("stop_audio"),
  playback: () => invoke("playback_status"),
  configurePlayback: (value) => invoke("configure_playback", { value }),
  saveConfig: (value) => invoke("save_configuration", { value }),
  analyze: (fileId, start, end, pixels, spectral, fftSize = 4096) =>
    invoke("analyze_audio", { fileId, start, end, pixels, spectral, fftSize }),
  retainLocal: (fileIds) => invoke("retain_local", { fileIds }),
};

// An explicit, session-only preview adapter. It never reads or writes user audio.
const documents = new Map<string, LabelDocument>();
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
const demo: DesktopClient = {
  audioDevices: async () => ({ devices: [], selected: null }),
  selectAudioDevice: async () => {
    throw new Error("浏览器演示不支持音频设备选择");
  },
  exportLabels: async () => {},
  retainLocal: async () => {},
  bootstrap: async () => ({
    platform: "browser",
    config: config as AppConfig,
    template: template as Template,
    configPath: "桌面应用的系统配置目录/settings.json",
    templatePath: "桌面应用的系统配置目录/template.json",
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
        ...template.fields.map((f) => f.key),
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
  saveLabels: async (fileId, expectedRevision, rows) => {
    const previous = documents.get(fileId);
    if (previous && previous.revision !== expectedRevision)
      throw new Error("演示版本冲突");
    const document = {
      fields: [
        "start_sec",
        "end_sec",
        "duration_sec",
        ...template.fields.map((f) => f.key),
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
  saveConfig: async () => {},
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
