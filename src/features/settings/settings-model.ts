import type { AppConfig } from "../../lib/contracts";
import { defaultDisplay, defaultTimeDisplay } from "../timeline/display-model";
import { t } from "../../lib/i18n";
export const settingItems = [
  ["language", "general", "语言"],
  ["theme", "appearance", "主题"],
  ["appearanceProfile", "appearance", "编辑主题"],
  ["fontFamily", "appearance", "界面字体"],
  ["monoFontFamily", "appearance", "等宽字体"],
  ["fontSize", "appearance", "界面字号"],
  ["accentColor", "appearance", "强调色"],
  ["appearancePreview", "appearance", "外观预览"],
  ["reducedMotion", "appearance", "减少动态效果"],
  ["leftWidth", "appearance", "左侧栏宽度"],
  ["rightWidth", "appearance", "右侧栏宽度"],
  ["autoAdvance", "general", "保存后自动打开下一个文件"],
  ["mode", "general", "默认绘制视图"],
  ["snap", "general", "默认吸附标注边界"],
  ["markers", "general", "默认显示标注"],
  ["budget", "audio", "解码缓存上限 / MiB"],
  ["bins", "audio", "波形概览采样数"],
  ["amplitudeScale", "drawing", "幅度刻度"],
  ["waveColor", "drawing", "波形颜色"],
  ["waveBackground", "drawing", "波形背景颜色"],
  ["waveGrid", "drawing", "波形网格线"],
  ["waveGridColor", "drawing", "波形网格颜色"],
  ["frequencyScale", "drawing", "频率刻度"],
  ["palette", "drawing", "频谱色图"],
  ["spectrumBackground", "drawing", "频谱背景颜色"],
  ["spectrumGrid", "drawing", "频谱网格线"],
  ["spectrumGridColor", "drawing", "频谱网格颜色"],
  ["fftSize", "drawing", "FFT 窗口"],
  ["dynamicRange", "drawing", "动态范围 / dB"],
  ["format", "drawing", "时间格式"],
  ["precision", "drawing", "时间小数位"],
  ["bindings", "shortcuts", "键盘快捷方式"],
  ["level", "logs", "日志等级"],
  ["retainedFiles", "logs", "保留日志文件数"],
  ["exportLogs", "logs", "导出运行日志"],
  ["paths", "advanced", "配置与标注模板"],
  ["extensions", "advanced", "扩展配置（预留）"],
] as const;
export type SettingId = (typeof settingItems)[number][0];
export type SettingsPage = (typeof settingItems)[number][1];
export const pageLabels: Record<SettingsPage, string> = {
  general: "常规",
  appearance: "外观与布局",
  audio: "音频",
  drawing: "绘制与时间",
  shortcuts: "键盘快捷方式",
  logs: "日志",
  advanced: "配置与模板",
};
export function searchSettings(query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<SettingsPage, string>();
  return settingItems.filter(([id, page, label]) => {
    const group = settingGroupStarts[id] ?? groups.get(page) ?? "";
    groups.set(page, group);
    return terms.every((term) =>
      `${id} ${label} ${t(label)} ${pageLabels[page]} ${t(pageLabels[page])} ${group} ${t(group)}`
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
    ...config.editor,
    display: { ...defaultDisplay, ...config.editor?.display },
    time: { ...defaultTimeDisplay, ...config.editor?.time },
  };
}

/** Group boundaries follow the ordered setting catalog; search still targets individual fields. */
export const settingGroupStarts: Partial<Record<SettingId, string>> = {
  language: "语言与区域",
  autoAdvance: "编辑行为",
  theme: "主题模式",
  appearanceProfile: "主题配色与字体",
  reducedMotion: "动效",
  leftWidth: "面板布局",
  budget: "解码与缓存",
  bins: "波形概览",
  amplitudeScale: "波形",
  frequencyScale: "频谱",
  fftSize: "分析参数",
  format: "时间显示",
  bindings: "操作绑定",
  level: "日志记录",
  exportLogs: "诊断",
  paths: "配置位置",
  extensions: "扩展",
};
