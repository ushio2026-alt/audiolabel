import { expect, it } from "vitest";
import { searchSettings, editorDefaults, settingsGroups, settingPrerequisite } from "./settings-model";
import config from "../../../config/defaults.json";
import type { AppConfig } from "../../lib/contracts";
it("finds exact names, multiple search terms and English labels rather than only category keywords", () => {
  expect(searchSettings("快捷标注 保存").map(i => i[0])).toEqual(["quickSaveMode"]);
  expect(searchSettings("左侧栏宽度").map((i) => i[0])).toEqual(["leftWidth"]);
  expect(searchSettings("  波形   网格  ").map((i) => i[0])).toEqual([
    "waveGrid",
    "waveGridColor",
  ]);
  expect(searchSettings("不存在")).toEqual([]);
});
it("merges older settings and partial drawing preferences without discarding defaults", () => {
  const old = config as AppConfig;
  expect(editorDefaults(old).display.waveBackground).toBeNull();
  expect(editorDefaults(old).references).toEqual({ maxLines: 2, unit: "milliseconds" });
  expect(editorDefaults(old).display).toMatchObject({ playheadColor: null, selectionBoundaryColor: null, referenceLineColor: null });
  const next = editorDefaults({
    ...old,
    editor: {
      mode: "both",
      display: { palette: "roseus" },
      time: { precision: "6" },
      references: { maxLines: 4 },
    },
  });
  expect(next.mode).toBe("both");
  expect(next.display.palette).toBe("roseus");
  expect(next.display.fftSize).toBe(4096);
  expect(next.time).toEqual({ format: "seconds", precision: "6", tickStep: 0 });
  expect(next.references).toEqual({ maxLines: 4, unit: "milliseconds" });
});
it("uses the Audacity display defaults without overwriting explicitly saved preferences", () => {
  expect(editorDefaults(config as AppConfig).display).toMatchObject({ frequencyScale: "mel", palette: "roseus", spectrumGain: 20, dynamicRange: 80, zeroPadding: 2 });
  expect(editorDefaults({ ...config, editor: { display: { frequencyScale: "log", palette: "gray" } } } as AppConfig).display).toMatchObject({ frequencyScale: "log", palette: "gray", spectrumGain: 20 });
});

it("keeps offscreen counts for old configs and hides the display mode when counts are disabled", () => {
  const legacy = { ...config, editor: undefined } as AppConfig;
  expect(editorDefaults(legacy).annotationCountMode).toBe("offscreen");
  const hidden: AppConfig = { ...legacy, editor: { showOffscreenAnnotations: false, annotationCountMode: "all" } };
  expect(editorDefaults(hidden).annotationCountMode).toBe("all");
  expect(settingPrerequisite("annotationCountMode", hidden)).toBe("showOffscreenAnnotations");
  expect(settingPrerequisite("annotationCountMode", legacy)).toBeUndefined();
});

it("defaults the ruler selection on for legacy settings and respects a saved opt-out", () => {
  expect(editorDefaults({ ...config, editor: undefined } as AppConfig).rulerSelection).toBe(true);
  expect(editorDefaults({ ...config, editor: { rulerSelection: false } } as AppConfig).rulerSelection).toBe(false);
  expect(searchSettings("时间刻度轴显示选区").map(item => item[0])).toEqual(["rulerSelection"]);
});

it("exposes all disk read limits together in advanced settings search", () => {
  expect(searchSettings("高级 并发").map(item => item[0])).toEqual(["catalogConcurrency", "checkConcurrency", "repairPreflightConcurrency"]);
});

it("removes the unused extension editor from navigation and search", () => { expect(searchSettings("扩展配置")).toEqual([]); });

it("fills legacy viewport preferences and finds the focus settings as one group", () => {
  const legacy = { ...config, editor: undefined } as AppConfig;
  expect(editorDefaults(legacy).viewport).toEqual({ wheelZoom: "direct", analysisDelayMs: 40, selectionPadding: 0, playheadFocus: "end" });
  expect(editorDefaults({ ...legacy, editor: { viewport: { selectionPadding: 0.5 } } }).viewport)
    .toEqual({ wheelZoom: "direct", analysisDelayMs: 40, selectionPadding: 0.5, playheadFocus: "end" });
  expect(searchSettings("视图缩放与聚焦").map(item => item[0])).toEqual(["wheelZoom", "selectionPadding", "playheadFocus"]);
});

it("groups resource limits in Advanced and keeps timeline preferences together", () => {
  expect(searchSettings("高级 音频缓存与分析性能").map(([id]) => id))
    .toEqual(["budget", "analysisBudget", "analysisThreads", "analysisDelayMs"]);
  expect(searchSettings("播放与导航 时间显示").map(([id]) => id)).toEqual(["format", "precision", "tickStep"]);
  expect(searchSettings("播放与导航 时间参考线").map(([id]) => id)).toEqual(["referenceLineColor", "referenceMaxLines", "referenceUnit"]);
  expect(settingsGroups("audio").find(group => group.title === "波形")?.items.map(([id]) => id)).toContain("bins");
});

it("keeps panel dimensions together and export preferences in their own annotation group", () => {
  expect(settingsGroups("appearance").find(group => group.title === "面板布局")?.items.map(([id]) => id)).toEqual(["leftWidth", "rightWidth", "annotationHeight"]);
  expect(settingsGroups("annotation").find(group => group.title === "标注文件导出")?.items.map(([id]) => id)).toEqual(["annotationExportDirectory", "annotationExportDepth", "annotationExportBudget", "annotationExportConcurrency"]);
});

it("hides disabled grid colors while keeping their enabling settings reachable from search", () => {
  const draft = { ...config, editor: { display: { waveGrid: false, spectrumGrid: false } } } as AppConfig;
  expect(settingPrerequisite("waveGridColor", draft)).toBe("waveGrid");
  expect(settingPrerequisite("spectrumGridColor", draft)).toBe("spectrumGrid");
  expect(searchSettings("波形网格颜色").map(([id]) => settingPrerequisite(id, draft) ?? id)).toEqual(["waveGrid"]);
  draft.editor!.display!.waveGrid = true;
  expect(settingPrerequisite("waveGridColor", draft)).toBeUndefined();
  expect(settingsGroups("appearance").find(group => group.title === "面板布局")?.items.every(([, , label]) => label.endsWith(" / px"))).toBe(true);
});

it("finds drawing defaults on the audio page and selection highlighting with selection appearance", () => {
  for (const query of ["默认显示标注", "默认吸附标注边界"]) {
    expect(searchSettings(query)[0]?.[1]).toBe("audio");
    expect(settingsGroups("audio").find(group => group.items.some(item => item[2] === query))?.title).toBe("绘制行为");
  }
  expect(settingsGroups("navigation").find(group => group.items.some(([id]) => id === "rulerSelection"))?.title).toBe("播放头与选区");
  expect(searchSettings("时间参考线").map(([id]) => id)).toEqual(["referenceLineColor", "referenceMaxLines", "referenceUnit"]);
});

it("locates marker counts with marker appearance and file browsing under general", () => {
  expect(settingsGroups("appearance").find(group => group.id === "markerIcon")?.items.map(([id]) => id))
    .toEqual(expect.arrayContaining(["showOffscreenAnnotations", "annotationCountFormat", "annotationCountMode"]));
  expect(searchSettings("常规 文件列表底部预留行数")[0]?.[0]).toBe("fileListContextRows");
  expect(searchSettings("播放与导航 微调")[0]?.[0]).toBe("boundaryStepMs");
});
