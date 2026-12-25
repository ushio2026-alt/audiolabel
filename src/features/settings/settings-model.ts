import { defaultViewportPreferences } from "../timeline/viewport-navigation";
import { defaultMarkerStyle } from "../timeline/marker-layout";
import { defaultReferences } from "../timeline/reference-lines";
import type { AppConfig } from "../../lib/contracts";
import { defaultDisplay, defaultTimeDisplay } from "../timeline/display-model";
import { t } from "../../lib/i18n";
export const settingItems = [
  ["language", "general", "语言"],
  ["fileListContextRows", "general", "文件列表底部预留行数"],
  ["theme", "appearance", "主题"],
  ["appearanceProfile", "appearance", "编辑主题"],
  ["fontFamily", "appearance", "界面字体"],
  ["monoFontFamily", "appearance", "等宽字体"],
  ["fontSize", "appearance", "界面字号"],
  ["accentColor", "appearance", "强调色"],
  ["appearancePreview", "appearance", "外观预览"],
  ["fileStatusIcons", "appearance", "文件状态图标"],
  ["fileStatusIconSize", "appearance", "文件状态图标大小"],
  ["markerIcon", "appearance", "标注标签图标"],
  ["markerOpacity", "appearance", "标签背景不透明度 / %"],
  ["markerRadius", "appearance", "标签圆角 / px"],
  ["markerMaxWidth", "appearance", "标签最大宽度 / px"],
  ["showOffscreenAnnotations", "appearance", "在标注标签内显示左右条数"],
  ["annotationCountFormat", "appearance", "条数提示格式"],
  ["annotationCountMode", "appearance", "条数提示的显示时机"],
  ["reducedMotion", "appearance", "减少动态效果"],
  ["leftWidth", "appearance", "左侧栏宽度 / px"],
  ["rightWidth", "appearance", "右侧栏宽度 / px"],
  ["annotationHeight", "appearance", "标注底栏高度 / px"],
  ["autoAdvance", "annotation", "保存后自动打开下一个文件"],
  ["quickSaveMode", "annotation", "快捷标注保存方式"],
  ["annotationFormat", "annotation", "标注文件格式"],
  ["saveTimePrecision", "annotation", "标注保存精度"],
  ["annotationReadLocations", "annotation", "标注文件读取位置"],
  ["annotationDirectory", "annotation", "标注文件输出位置"],
  ["deselectOnRepeatClick", "annotation", "再次点击已选标注时取消选择"],
  ["autoSelectAnnotation", "annotation", "打开音频时自动选中标注"],
  ["autoSelectOrdinal", "annotation", "选中第几条标注"],
  ["selectionChannel", "annotation", "选区标注通道"],
  ["checksMaxIssues", "annotation", "结果保留上限"],
  ["statisticsMaxFiles", "annotation", "统计文件上限"],
  ["statisticsMaxGroupFields", "annotation", "分组字段上限"],
  ["annotationExportDirectory", "annotation", "标注导出目录"],
  ["annotationExportDepth", "annotation", "导出目录层级"],
  ["annotationExportBudget", "annotation", "导出副本总量上限 / MiB"],
  ["annotationExportConcurrency", "annotation", "导出复制并发数"],
  ["mode", "audio", "默认绘制视图"],
  ["markers", "audio", "默认显示标注"],
  ["snap", "audio", "默认吸附标注边界"],
  ["bins", "audio", "波形概览采样数"],
  ["amplitudeScale", "audio", "幅度刻度"],
  ["waveColor", "audio", "波形颜色"],
  ["waveBackground", "audio", "波形背景颜色"],
  ["waveGrid", "audio", "波形网格线"],
  ["waveGridColor", "audio", "波形网格颜色"],
  ["frequencyScale", "audio", "频率刻度"],
  ["palette", "audio", "频谱色图"],
  ["dynamicRange", "audio", "动态范围 / dB"],
  ["spectrumGain", "audio", "显示增益 / dB"],
  ["frequencyGain", "audio", "高频增益 / dB/dec"],
  ["minFrequency", "audio", "最低频率 / Hz"],
  ["maxFrequency", "audio", "最高频率 / Hz"],
  ["spectrumBackground", "audio", "频谱背景颜色"],
  ["spectrumGrid", "audio", "频谱网格线"],
  ["spectrumGridColor", "audio", "频谱网格颜色"],
  ["fftSize", "audio", "FFT 窗口"],
  ["zeroPadding", "audio", "补零倍数"],
  ["channelDividerColor", "audio", "通道分割线颜色"],
  ["channelDividerWidth", "audio", "通道分割线粗细 / px"],
  ["viewDividerColor", "audio", "视图分割线颜色"],
  ["viewDividerWidth", "audio", "视图分割线粗细 / px"],
  ["pauseOnSelectionChange", "navigation", "调整选区或播放头时暂停"],
  ["followPlayhead", "navigation", "播放时视图跟随播放头"],
  ["pauseOnAnnotationDialog", "navigation", "打开新增标注窗口时暂停"],
  ["playheadColor", "navigation", "播放头颜色"],
  ["selectionBoundaryColor", "navigation", "选区边界颜色"],
  ["hideSelectionPlayhead", "navigation", "创建选区时隐藏播放头"],
  ["boundaryStepMs", "navigation", "边界微调步长 / 毫秒"],
  ["selectionArrowKeys", "navigation", "有选区时用方向键调整边界"],
  ["rulerSelection", "navigation", "时间刻度轴显示选区"],
  ["wheelZoom", "navigation", "滚轮缩放方式"],
  ["selectionPadding", "navigation", "选区聚焦左右留白 / 秒"],
  ["playheadFocus", "navigation", "无选区时聚焦范围"],
  ["format", "navigation", "时间格式"],
  ["precision", "navigation", "时间小数位"],
  ["tickStep", "navigation", "刻度间隔"],
  ["referenceLineColor", "navigation", "分隔线颜色"],
  ["referenceMaxLines", "navigation", "分隔线数量上限"],
  ["referenceUnit", "navigation", "分隔线间隔单位"],
  ["bindings", "shortcuts", "键盘快捷方式"],
  ["catalogConcurrency", "advanced", "目录摘要读取并发数"],
  ["checkConcurrency", "advanced", "标注检查并发数"],
  ["repairPreflightConcurrency", "advanced", "转换预检并发数"],
  ["budget", "advanced", "解码缓存上限 / MiB"],
  ["analysisBudget", "advanced", "分析缓存上限 / MiB"],
  ["analysisThreads", "advanced", "FFT 计算线程数"],
  ["analysisDelayMs", "advanced", "视窗分析等待 / 毫秒"],
  ["level", "advanced", "日志等级"],
  ["retainedFiles", "advanced", "保留日志文件数"],
  ["exportLogs", "advanced", "导出运行日志"],
  ["paths", "advanced", "配置与标注模板"],
  ["appInfo", "about", "版本与构建信息"],
  ["checkUpdates", "about", "检查更新"],
  ["updateSource", "about", "更新源"],
  ["updateUrl", "about", "自定义更新清单地址"],
  ["checkOnStartup", "about", "启动时检查更新"],
  ["updateInterval", "about", "定时检查更新"],
] as const;
export type SettingId = (typeof settingItems)[number][0];
export type SettingsPage = (typeof settingItems)[number][1];
export const pageLabels: Record<SettingsPage, string> = {
  general: "常规",
  annotation: "标注",
  appearance: "外观与布局",
  audio: "音频与绘制",
  navigation: "播放与导航",
  shortcuts: "键盘快捷方式",
  advanced: "高级",
  about: "关于 AudioLabel",
};
export function searchSettings(query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<SettingsPage, string>();
  return settingItems.filter(([id, page, label]) => {
    const group = settingGroupStarts[id] ?? groups.get(page) ?? "";
    groups.set(page, group);
    return terms.every((term) =>
      `${id} ${id === "budget" ? "audio.maxDecodedMiB" : ""} ${label} ${t(label)} ${pageLabels[page]} ${t(pageLabels[page])} ${group} ${t(group)}`
        .toLocaleLowerCase()
        .includes(term),
    );
  });
}
export function editorDefaults(config: AppConfig) {
  return {
    mode: "waveform" as const,
    snap: true,
    markers: true,
    rulerSelection: true,
    hideSelectionPlayhead: true,
    selectionArrowKeys: true,
    boundaryStepMs: 1,
    showOffscreenAnnotations: true,
    annotationCountFormat: "compact" as const,
    annotationCountMode: "offscreen" as const,
    ...config.editor,
    markerStyle: { ...defaultMarkerStyle, ...config.editor?.markerStyle },
    viewport: { ...defaultViewportPreferences, ...config.editor?.viewport },
    references: { ...defaultReferences, ...config.editor?.references },
    display: { ...defaultDisplay, ...config.editor?.display },
    time: { ...defaultTimeDisplay, ...config.editor?.time },
  };
}

/** Group boundaries follow the ordered setting catalog; search still targets individual fields. */
export const settingGroupStarts: Partial<Record<SettingId, string>> = {
  language: "语言与区域",
  fileListContextRows: "文件浏览",
  autoAdvance: "标注保存",
  annotationFormat: "标注文件",
  mode: "绘制行为",
  deselectOnRepeatClick: "标注选择",
  selectionChannel: "多通道标注",
  statisticsMaxFiles: "标注统计",
  annotationExportDirectory: "标注文件导出",
  checksMaxIssues: "标注检查",
  theme: "主题模式",
  appearanceProfile: "主题配色与字体",
  fileStatusIcons: "文件列表",
  markerIcon: "标注标签",
  reducedMotion: "动效",
  leftWidth: "面板布局",
  bins: "波形",
  frequencyScale: "频谱",
  fftSize: "分析参数",
  format: "时间显示",
  wheelZoom: "视图缩放与聚焦",
  pauseOnSelectionChange: "播放行为",
  playheadColor: "播放头与选区",
  referenceLineColor: "时间参考线",
  channelDividerColor: "通道与视图分割线",
  bindings: "操作绑定",
  catalogConcurrency: "文件处理并发数",
  budget: "音频缓存与分析性能",
  level: "日志记录",
  exportLogs: "诊断",
  paths: "配置位置",
  appInfo: "应用信息",
  checkUpdates: "软件更新",
};

/** Groups own their fields so only adjacent rows inside one group share a divider. */
export function settingsGroups(page: SettingsPage) {
  const groups: {
    id: SettingId;
    title: string;
    items: (typeof settingItems)[number][];
  }[] = [];
  for (const item of settingItems.filter((item) => item[1] === page)) {
    const title = settingGroupStarts[item[0]];
    if (title || !groups.length)
      groups.push({ id: item[0], title: title ?? pageLabels[page], items: [] });
    groups[groups.length - 1].items.push(item);
  }
  return groups;
}

/** Dependent controls remain searchable; navigation targets their enabling setting. */
export function settingPrerequisite(id: SettingId, config: AppConfig): SettingId | undefined {
  if (id === "updateUrl" && config.updates?.source !== "custom") return "updateSource";
  if (id === "autoSelectOrdinal" && !config.annotation?.autoSelectAnnotation) return "autoSelectAnnotation";
  if ((id === "annotationCountMode" || id === "annotationCountFormat") && config.editor?.showOffscreenAnnotations === false) return "showOffscreenAnnotations";
  const display = editorDefaults(config).display;
  if (id === "waveGridColor" && !display.waveGrid) return "waveGrid";
  if (id === "spectrumGridColor" && !display.spectrumGrid) return "spectrumGrid";
}
