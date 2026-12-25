import { AnnotationExportDirectory } from "../features/settings/AnnotationExportSettings";
import { ioCapabilities } from "../lib/io-concurrency";
import { AnnotationLocationSettings } from "../features/settings/AnnotationLocationSettings";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Palette,
  AudioLines,
  Navigation,
  Keyboard,
  FileJson2,
  FileText,
  SlidersHorizontal,
  Download,
  ArrowRight,
  Info,
  RotateCcw,
} from "lucide-react";
import { t, getLocale, setLocale, type Locale } from "../lib/i18n";
import { SearchInput } from "./ui/search-input";
import { SystemFontPicker } from "../features/settings/SystemFontPicker";
import {
  appearanceSettings,
  appearanceVariables,
  updateThemeAppearance,
  type Theme,
} from "../features/settings/appearance";
import { LivePreferences } from "../features/settings/live-preferences";
import { useTheme } from "../features/settings/use-theme";
import { MarkerIconEditor, StatusIconEditor } from "../features/settings/StatusIconEditor";
import { statusIconSize, statusIconSizes } from "../features/workbench/file-status";
import { ThemeChoices } from "../features/settings/ThemeChoices";
import { defaultUpdates, validFeed, type UpdatePreferences } from "../features/updates/update-session";
import { AboutAudioLabel } from "../features/settings/AboutAudioLabel";
import { DrawingViewSelect } from "../features/timeline/DrawingViewSelect";
import { defaultCheckOptions, maxCheckIssues } from "../features/checks/checks-session";
import { Spinner } from "./ui/spinner";
import { Button } from "./ui/button";
import configDefaults from "../../config/defaults.json";
import { Switch } from "./ui/switch";
import { Dialog, Input, Select, Slider, IconButton } from "./ui/controls";
import { ShortcutEditor } from "../features/settings/ShortcutEditor";
import {
  editorDefaults,
  pageLabels,
  searchSettings,
  settingsGroups,
  settingPrerequisite,
  type SettingId,
  type SettingsPage,
} from "../features/settings/settings-model";
import { defaultPlaybackPreferences } from "../features/timeline/playback-preferences";
import { canvasColorTokens, fftWindowSizes, timeTickSteps } from "../features/timeline/display-model";
import { ColorSetting } from "../features/timeline/DisplaySettings";
import { shortcutError } from "../features/shortcuts/shortcuts";
import { exportLogs } from "../features/settings/export-logs";
import { native } from "../lib/desktop";
import { notify } from "../features/notifications/notifications";
import type { AppConfig, Boot } from "../lib/contracts";
import type { Outcome } from "../features/session/annotation-session";
const pages: { id: SettingsPage; icon: typeof Palette }[] = [
  { id: "general", icon: SlidersHorizontal },
  { id: "appearance", icon: Palette },
  { id: "audio", icon: AudioLines },
  { id: "navigation", icon: Navigation },
  { id: "annotation", icon: FileText },
  { id: "shortcuts", icon: Keyboard },
  { id: "advanced", icon: FileJson2 },
  { id: "about", icon: Info },
];
export function Settings({
  open,
  onOpenChange,
  boot,
  onSave,
  onCheckUpdates,
  initialPage = "general",
}: {
  onCheckUpdates?: (prefs: UpdatePreferences) => void;
  initialPage?: SettingsPage;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  boot: Boot;
  onSave: (config: AppConfig) => Promise<Outcome>;
}) {
  const [draft, setDraft] = useState(boot.config),
    [page, setPage] = useState<SettingsPage>("general"),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [autoSaving, setAutoSaving] = useState(false),
    [focusedSetting, setFocusedSetting] = useState<SettingId | null>(null),
    [exporting, setExporting] = useState(false),
    [language, setLanguage] = useState<Locale>(getLocale);
  const systemTheme = useTheme("system");
  const [profile, setProfile] = useState<Theme>("dark");
  const opened = useRef(false);
  const saved = useRef(boot.config);
  const saveCallback = useRef(onSave);
  saved.current = boot.config;
  saveCallback.current = onSave;
  const [live] = useState(
    () =>
      new LivePreferences(
        () => saved.current,
        async (config) => {
          const result = await saveCallback.current(config);
          if (result.ok) saved.current = config;
          return result;
        },
        (busy, message) => {
          setAutoSaving(busy);
          setError(message);
        },
      ),
  );
  useEffect(() => () => live.dispose(), [live]);
  useEffect(() => {
    if (open && !opened.current) {
      setPage(initialPage);
      setDraft(structuredClone(boot.config));
      setProfile(
        boot.config.workspace.theme === "system"
          ? systemTheme
          : boot.config.workspace.theme,
      );
      setLanguage(getLocale());
      setError("");
      setQuery("");
      setFocusedSetting(null);
    }
    opened.current = open;
  }, [open, boot.config]);
  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusedSetting) pageRef.current?.scrollTo({ top: 0 });
  }, [page, query]);
  useEffect(() => {
    if (!focusedSetting || !open) return;
    const target = pageRef.current?.querySelector<HTMLElement>(
      `[data-setting="${focusedSetting}"]`,
    );
    const viewport = pageRef.current;
    const frame = requestAnimationFrame(() => {
      if (target?.isConnected && viewport) {
        // Wait for mounted controls and the dialog focus scope after results disappear.
        // Scroll only this pane; tall settings should reveal their heading.
        viewport.scrollTo({ top: viewport.scrollTop + target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 8, behavior: "instant" });
        const control = target.querySelector<HTMLElement>('input:not([hidden]):not([type="hidden"]):not(:disabled),textarea:not(:disabled),button:not(:disabled),[tabindex="0"]:not([aria-disabled="true"])');
        (control ?? target).focus({ preventScroll: true });
      }
    });
    const timer = setTimeout(() => setFocusedSetting(null), 1600);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [focusedSetting, open]);
  const navigate = (id: SettingId, targetPage: SettingsPage) => {
    setQuery("");
    setPage(targetPage);
    setFocusedSetting(settingPrerequisite(id, draft) ?? id);
  };
  const capabilities = boot.ioCapabilities ?? ioCapabilities();
  const playback = { ...defaultPlaybackPreferences, ...draft.playback };
  const editor = editorDefaults(draft),
    conflict = shortcutError(draft.shortcuts, draft.quickAnnotations),
    matches = searchSettings(query);
  const active = pages.find((p) => p.id === page)!;
  const searching = !!query.trim();
  const changeEditor = (patch: Partial<NonNullable<AppConfig["editor"]>>) =>
    setDraft((d) => ({ ...d, editor: { ...editorDefaults(d), ...patch } }));
  const updates = draft.updates ?? defaultUpdates;
  const changed = open && page === "about" && (language !== getLocale() || JSON.stringify(draft) !== JSON.stringify(boot.config));
  const changeUpdates = (patch: Partial<UpdatePreferences>) =>
    setDraft(current => ({ ...current, updates: { ...updates, ...patch } }));
  const save = async (check = false) => {
    if (updates.source === "custom" && !validFeed(updates.customUrl)) {
      setError(t("请填写不含凭据、查询参数或片段的 HTTPS 更新清单地址。"));
      return;
    }
    if (conflict) {
      setError(conflict);
      return;
    }
    if (Object.values(draft.performance ?? {}).some(value => !Number.isInteger(value) || value < 1 || value > capabilities.maxConcurrency)) {
      setError(t("并发数须为 1–{0} 的整数。", [capabilities.maxConcurrency]));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await onSave(draft);
      if (result.ok) {
        setLocale(language);
        onOpenChange(false);
        if (check) onCheckUpdates?.(updates);
      } else setError(result.error.message);
    } finally {
      setSaving(false);
    }
  };
  const select = (
    label: string,
    value: string | number,
    options: readonly (readonly [string | number, string])[],
    onChange: (v: string) => void,
  ) => (
    <Select
      label={t(label)}
      value={String(value)}
      options={options.map(([value, label]) => ({
        value: String(value),
        label: t(label),
      }))}
      onChange={onChange}
    />
  );
  const number = (
    label: string,
    value: number,
    min: number,
    max: number,
    onChange: (v: number) => void,
  ) => (
    <Input
      aria-label={t(label)}
      type="number"
      style={{ width: `min(100%, calc(${Math.max(String(min).length, String(max).length)}ch + 3rem))` }}
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
  const updateDisplay = (patch: Partial<typeof editor.display>) =>
    changeEditor({ display: { ...editor.display, ...patch } });
  const color = (
    key:
      | "channelDividerColor"
      | "viewDividerColor"
      | "playheadColor"
      | "selectionBoundaryColor"
      | "referenceLineColor"
      | "waveBackground"
      | "spectrumBackground"
      | "waveGridColor"
      | "spectrumGridColor",
    label: string,
  ) => (
    <ColorSetting
      label={t(label)}
      shortLabel=""
      token={canvasColorTokens[key]}
      value={editor.display[key]}
      onChange={(v) => updateDisplay({ [key]: v })}
    />
  );
  const appearance = appearanceSettings(draft, profile);
  const changeAppearance = (patch: Partial<typeof appearance>) => {
    const { reducedMotion, ...themePatch } = patch;
    const nextConfig = updateThemeAppearance(draft, profile, themePatch);
    if (reducedMotion !== undefined) nextConfig.reducedMotion = reducedMotion;
    const next = appearanceSettings(
      { ...draft, appearance: nextConfig },
      profile,
    );
    setDraft((d) => ({ ...d, appearance: nextConfig }));
    if (
      Number.isInteger(next.fontSize) &&
      next.fontSize >= 11 &&
      next.fontSize <= 16
    )
      live.change({ appearance: nextConfig });
  };
  const font = (
    key: "fontFamily" | "monoFontFamily",
    label: string,
    suggestions: string[],
  ) => (
    <SystemFontPicker
      id={key}
      label={t(label)}
      value={appearance[key]}
      onChange={(v) => changeAppearance({ [key]: v })}
      suggestions={suggestions}
    />
  );
  const appearanceColor = (
    key: "accentColor",
    label: string,
    token: string,
  ) => (
    <ColorSetting
      label={t(label)}
      shortLabel=""
      token={token}
      value={appearance[key]}
      onChange={(v) => changeAppearance({ [key]: v })}
    />
  );
  const controls: Record<SettingId, ReactNode> = {
    checkUpdates: <Button variant="outline" disabled={!onCheckUpdates || autoSaving || exporting || saving} onClick={() => {
      if (changed) void save(true);
      else { onOpenChange(false); onCheckUpdates?.(updates); }
    }}>{changed ? t("保存并检查更新") : t("立即检查")}</Button>,
    updateSource: select("更新源", updates.source, [["github", "GitHub Releases"], ["custom", "自定义"]],
      source => changeUpdates({ source: source === "custom" ? "custom" : "github",
        customUrl: validFeed(updates.customUrl) ? updates.customUrl : "" })),
    updateUrl: <Input aria-label={t("自定义更新清单地址")} placeholder="https://example.org/latest.json"
      value={updates.customUrl} maxLength={2048} onChange={e => changeUpdates({ customUrl: e.target.value })} />,
    checkOnStartup: <Switch label={t("启动时检查更新")} checked={updates.startup} onChange={startup => changeUpdates({ startup })} />,
    updateInterval: select("定时检查更新", updates.intervalHours,
      [[0, "关闭"], ...[1, 6, 12, 24].map(n => [n, t("每 {0} 小时", [n])] as const)],
      value => changeUpdates({ intervalHours: Number(value) })),
    appInfo: <AboutAudioLabel platform={boot.platform} architecture={boot.architecture} debugBuild={boot.debugBuild} />,
    appearanceProfile: select(
      "编辑主题",
      profile,
      [
        ["light", "浅色主题"],
        ["dark", "深色主题"],
      ],
      (v) => setProfile(v as Theme),
    ),
    language: select(
      "语言",
      language,
      [
        ["zh-CN", "简体中文"],
        ["en", "English"],
      ],
      (v) => {
        setLanguage(v as Locale);
        setLocale(v as Locale);
      },
    ),
    fontFamily: font("fontFamily", "界面字体", [
      "Arial",
      "Helvetica Neue",
      "PingFang SC",
      "Microsoft YaHei",
      "Noto Sans",
    ]),
    monoFontFamily: font("monoFontFamily", "等宽字体", [
      "SF Mono",
      "Menlo",
      "Consolas",
      "JetBrains Mono",
      "Noto Sans Mono",
    ]),
    fontSize: number("界面字号", appearance.fontSize, 11, 16, (v) =>
      changeAppearance({ fontSize: v }),
    ),
    accentColor: appearanceColor(
      "accentColor",
      "强调色",
      `--${profile}-theme-accent`,
    ),
    reducedMotion: (
      <Switch
        label={t("减少动态效果")}
        checked={appearance.reducedMotion}
        onChange={(v) => changeAppearance({ reducedMotion: v })}
      />
    ),
    fileStatusIcons: <StatusIconEditor value={draft.fileStatusIcons} size={statusIconSize(draft.fileStatusIconSize)} onChange={fileStatusIcons => {
      setDraft(d => ({ ...d, fileStatusIcons }));
      live.change({ fileStatusIcons });
    }} />,
    markerIcon: <MarkerIconEditor value={draft.markerIcon} onChange={markerIcon => {
      setDraft(d => ({ ...d, markerIcon }));
      live.change({ markerIcon });
    }} />,
    fileStatusIconSize: <div className="status-icon-size-control">
      <Slider label={t("文件状态图标大小")} min={statusIconSizes.min} max={statusIconSizes.max} step={1} value={[statusIconSize(draft.fileStatusIconSize)]} onChange={([value]) => {
        const fileStatusIconSize = statusIconSize(value);
        setDraft(d => ({ ...d, fileStatusIconSize })); live.change({ fileStatusIconSize });
      }} />
      <span>{statusIconSize(draft.fileStatusIconSize)}px</span>
      <IconButton label={t("恢复默认图标大小")} disabled={statusIconSize(draft.fileStatusIconSize) === statusIconSizes.default} onClick={() => {
        setDraft(d => ({ ...d, fileStatusIconSize: statusIconSizes.default })); live.change({ fileStatusIconSize: statusIconSizes.default });
      }}><RotateCcw size={15} /></IconButton>
    </div>,
    appearancePreview: (
      <div
        className="appearance-preview"
        data-theme={profile}
        style={appearanceVariables(appearance, profile)}
      >
        <div>
          <span>{t("音频标注工作台")}</span>
        </div>
        <code>00:12.345 — 00:18.600</code>
        <p className="setting-hint">
          {t("字体使用本机已安装字体；找不到时回退到系统字体。留空恢复默认。")}
        </p>
      </div>
    ),
    theme: (
      <ThemeChoices
        value={draft.workspace.theme}
        onChange={(theme) => {
          setProfile(theme === "system" ? systemTheme : theme);
          setDraft((d) => ({ ...d, workspace: { ...d.workspace, theme } }));
          live.change({ theme });
        }}
      />
    ),
    fileListContextRows: number("文件列表底部预留行数", draft.workspace.fileListContextRows ?? configDefaults.workspace.fileListContextRows, 0, 10, fileListContextRows =>
      setDraft({ ...draft, workspace: { ...draft.workspace, fileListContextRows } }),
    ),
    leftWidth: number("左侧栏宽度 / px", draft.workspace.leftWidth, 180, 400, (v) =>
      setDraft({ ...draft, workspace: { ...draft.workspace, leftWidth: v } }),
    ),
    rightWidth: number(
      "右侧栏宽度 / px",
      draft.workspace.rightWidth,
      180,
      480,
      (v) =>
        setDraft({
          ...draft,
          workspace: { ...draft.workspace, rightWidth: v },
        }),
    ),
    annotationHeight: number("标注底栏高度 / px", draft.workspace.annotationHeight ?? 120, 100, 480, (annotationHeight) =>
      setDraft({ ...draft, workspace: { ...draft.workspace, annotationHeight } }),
    ),
    autoAdvance: (
      <Switch
        label={t("保存后自动打开下一个文件")}
        checked={draft.workspace.autoAdvance}
        onChange={(v) =>
          setDraft({
            ...draft,
            workspace: { ...draft.workspace, autoAdvance: v },
          })
        }
      />
    ),
    deselectOnRepeatClick: (
      <Switch
        label={t("再次点击已选标注时取消选择")}
        checked={draft.annotation?.deselectOnRepeatClick ?? false}
        onChange={deselectOnRepeatClick => setDraft({
          ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, deselectOnRepeatClick },
        })}
      />
    ),
    autoSelectAnnotation: <Switch label={t("打开音频时自动选中标注")}
      checked={draft.annotation?.autoSelectAnnotation ?? false}
      onChange={autoSelectAnnotation => setDraft({
        ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, autoSelectAnnotation },
      })} />,
    autoSelectOrdinal: number("选中第几条标注", draft.annotation?.autoSelectOrdinal ?? 1, 1, 100000,
      autoSelectOrdinal => setDraft({
        ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, autoSelectOrdinal },
      })),
    selectionChannel: select("选区标注通道", draft.annotation?.selectionChannel ?? 1,
        Array.from({ length: 32 }, (_, i) => [i + 1, `CH${i + 1}`] as const),
        value => setDraft({ ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, selectionChannel: Number(value) } })),
    channelDividerColor: color("channelDividerColor", "通道分割线颜色"),
    viewDividerColor: color("viewDividerColor", "视图分割线颜色"),
    channelDividerWidth: number("通道分割线粗细 / px", editor.display.channelDividerWidth, 1, 6, value => updateDisplay({ channelDividerWidth: value })),
    viewDividerWidth: number("视图分割线粗细 / px", editor.display.viewDividerWidth, 1, 6, value => updateDisplay({ viewDividerWidth: value })),
    quickSaveMode: select(
      "快捷标注保存方式", draft.annotation?.quickSaveMode ?? "direct",
      [["direct", "直接保存（默认）"], ["confirm", "弹窗手动确认保存"]],
      (v) => setDraft({ ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, quickSaveMode: v as "direct" | "confirm" } }),
    ),
    annotationFormat: select(
      "标注文件格式", draft.annotation?.format ?? "txt",
      [["txt", "TXT（TSV，默认）"], ["tsv", "TSV（制表符分隔）"], ["csv", "CSV（逗号分隔）"], ["json", "JSON（完整标注）"]],
      (v) => setDraft({ ...draft, annotation: { timePrecision: "milliseconds", ...draft.annotation, format: v as "txt" | "tsv" | "csv" | "json" } }),
    ),
    annotationReadLocations: <AnnotationLocationSettings mode="read" value={draft.annotation} onError={setError} onChange={annotation => setDraft(current => ({ ...current, annotation }))} />,
    annotationDirectory: <AnnotationLocationSettings mode="save" value={draft.annotation} onError={setError} onChange={annotation => setDraft(current => ({ ...current, annotation }))} />,
    saveTimePrecision: select(
      "标注保存精度",
      draft.annotation?.timePrecision ?? "milliseconds",
      [
        ["milliseconds", "毫秒（默认）"],
        ["samples", "采样点精度"],
      ],
      (v) =>
        setDraft({
          ...draft,
          annotation: { ...draft.annotation, timePrecision: v as "milliseconds" | "samples" },
        }),
    ),
    mode: <DrawingViewSelect value={editor.mode} onChange={(mode) => changeEditor({ mode })} />,
    snap: (
      <Switch
        label={t("默认吸附标注边界")}
        checked={editor.snap}
        onChange={(v) => changeEditor({ snap: v })}
      />
    ),
    markers: (
      <Switch
        label={t("默认显示标注")}
        checked={editor.markers}
        onChange={(v) => changeEditor({ markers: v })}
      />
    ),
    hideSelectionPlayhead: <Switch label={t("创建选区时隐藏播放头")} checked={editor.hideSelectionPlayhead}
      onChange={hideSelectionPlayhead => changeEditor({ hideSelectionPlayhead })} />,
    selectionArrowKeys: <Switch label={t("有选区时用方向键调整边界")} checked={editor.selectionArrowKeys}
      onChange={selectionArrowKeys => changeEditor({ selectionArrowKeys })} />,
    boundaryStepMs: number("边界微调步长 / 毫秒", editor.boundaryStepMs, 1, 1000, boundaryStepMs => changeEditor({ boundaryStepMs })),
    showOffscreenAnnotations: (
      <Switch label={t("在标注标签内显示左右条数")} checked={editor.showOffscreenAnnotations}
        onChange={showOffscreenAnnotations => changeEditor({ showOffscreenAnnotations })} />
    ),
    markerOpacity: number("标签背景不透明度 / %", editor.markerStyle.opacity, 0, 100,
      opacity => changeEditor({ markerStyle: { ...editor.markerStyle, opacity } })),
    markerRadius: number("标签圆角 / px", editor.markerStyle.radius, 0, 14,
      radius => changeEditor({ markerStyle: { ...editor.markerStyle, radius } })),
    markerMaxWidth: number("标签最大宽度 / px", editor.markerStyle.maxWidth, 160, 280,
      maxWidth => changeEditor({ markerStyle: { ...editor.markerStyle, maxWidth } })),
    annotationCountFormat: select("条数提示格式", editor.annotationCountFormat,
      [["compact", "简洁（←2 3→）"], ["detailed", "详细（左侧2条 · 右侧3条）"]],
      value => changeEditor({ annotationCountFormat: value === "detailed" ? "detailed" : "compact" })),
    annotationCountMode: select("条数提示的显示时机", editor.annotationCountMode,
      [["offscreen", "有标注在视窗外时"], ["all", "文件有多条标注时"]],
      value => changeEditor({ annotationCountMode: value === "all" ? "all" : "offscreen" })),
    rulerSelection: (
      <Switch
        label={t("时间刻度轴显示选区")}
        checked={editor.rulerSelection}
        onChange={(v) => changeEditor({ rulerSelection: v })}
      />
    ),
    annotationExportDirectory: <AnnotationExportDirectory value={draft.annotationExport?.directory} onChange={directory => setDraft({ ...draft, annotationExport: { ...draft.annotationExport, directory } })} onError={message => notify("error", message)} />,
    annotationExportDepth: number("导出目录层级", draft.annotationExport?.directoryDepth ?? 1, 0, 16, directoryDepth => setDraft({ ...draft, annotationExport: { ...draft.annotationExport, directoryDepth } })),
    annotationExportConcurrency: number("导出复制并发数", draft.annotationExport?.concurrency ?? 4, 1, 8, concurrency => setDraft({ ...draft, annotationExport: { ...draft.annotationExport, concurrency } })),
    annotationExportBudget: number("导出副本总量上限 / MiB", draft.annotationExport?.maxMiB ?? 1024, 1, 102400, maxMiB => setDraft({ ...draft, annotationExport: { ...draft.annotationExport, maxMiB } })),
    statisticsMaxGroupFields: number("分组字段上限", draft.statistics?.maxGroupFields ?? 4, 1, 12, (maxGroupFields) => setDraft({ ...draft, statistics: { maxFiles: 50000, ...draft.statistics, maxGroupFields } })),
    catalogConcurrency: number("目录摘要读取并发数", (draft.performance?.catalogConcurrency ?? capabilities.recommended.catalogConcurrency), 1, capabilities.maxConcurrency, catalogConcurrency => setDraft({ ...draft, performance: { ...draft.performance, catalogConcurrency } })),
    checkConcurrency: number("标注检查并发数", (draft.performance?.checkConcurrency ?? capabilities.recommended.checkConcurrency), 1, capabilities.maxConcurrency, checkConcurrency => setDraft({ ...draft, performance: { ...draft.performance, checkConcurrency } })),
    repairPreflightConcurrency: number("转换预检并发数", (draft.performance?.repairPreflightConcurrency ?? capabilities.recommended.repairPreflightConcurrency), 1, capabilities.maxConcurrency, repairPreflightConcurrency => setDraft({ ...draft, performance: { ...draft.performance, repairPreflightConcurrency } })),
    checksMaxIssues: number("结果保留上限", draft.annotationChecks?.maxIssues ?? defaultCheckOptions.maxIssues, 1, maxCheckIssues, (maxIssues) => setDraft({ ...draft, annotationChecks: { maxIssues } })),
    statisticsMaxFiles: number(
      "统计文件上限",
      draft.statistics?.maxFiles ?? 50000,
      1,
      500000,
      (maxFiles) => setDraft({ ...draft, statistics: { ...draft.statistics, maxFiles } }),
    ),
    budget: number(
      "解码缓存上限 / MiB",
      draft.audio.maxDecodedMiB,
      16,
      1024,
      (v) =>
        setDraft({ ...draft, audio: { ...draft.audio, maxDecodedMiB: v } }),
    ),
    analysisThreads: number("FFT 计算线程数", draft.audio.analysisThreads ?? 0, 0, 16, analysisThreads => setDraft({ ...draft, audio: { ...draft.audio, analysisThreads } })),
    analysisBudget: number("分析缓存上限 / MiB", draft.audio.maxAnalysisMiB ?? 128, 16, 1024,
      v => setDraft({ ...draft, audio: { ...draft.audio, maxAnalysisMiB: v } })),
    bins: number("波形概览采样数", draft.audio.waveformBins, 256, 8192, (v) =>
      setDraft({ ...draft, audio: { ...draft.audio, waveformBins: v } }),
    ),
    amplitudeScale: select(
      "幅度刻度",
      editor.display.amplitudeScale,
      [
        ["linear", "线性幅度"],
        ["db", "幅度 dBFS"],
      ],
      (v) => updateDisplay({ amplitudeScale: v as "linear" | "db" }),
    ),
    waveColor: select(
      "波形颜色",
      editor.display.waveColor,
      [
        ["green", "绿色"],
        ["cyan", "青色"],
        ["purple", "紫色"],
        ["amber", "琥珀"],
      ],
      (v) => updateDisplay({ waveColor: v as typeof editor.display.waveColor }),
    ),
    waveBackground: color("waveBackground", "波形背景颜色"),
    waveGridColor: color("waveGridColor", "波形网格颜色"),
    spectrumBackground: color("spectrumBackground", "频谱背景颜色"),
    spectrumGridColor: color("spectrumGridColor", "频谱网格颜色"),
    waveGrid: (
      <Switch
        label={t("波形网格线")}
        checked={editor.display.waveGrid}
        onChange={(v) => updateDisplay({ waveGrid: v })}
      />
    ),
    spectrumGrid: (
      <Switch
        label={t("频谱网格线")}
        checked={editor.display.spectrumGrid}
        onChange={(v) => updateDisplay({ spectrumGrid: v })}
      />
    ),
    frequencyScale: select(
      "频率刻度",
      editor.display.frequencyScale,
      [
        ["mel", "Mel 频率（默认）"],
        ["linear", "线性频率"],
        ["log", "对数频率"],
      ],
      (v) => updateDisplay({ frequencyScale: v as typeof editor.display.frequencyScale }),
    ),
    palette: select(
      "频谱色图",
      editor.display.palette,
      [
        ["fire", "火焰"],
        ["violet", "紫罗兰"],
        ["gray", "灰度"],
        ["gray-reversed", "反转灰度"],
        ["roseus", "玫瑰彩色"],
      ],
      (v) => updateDisplay({ palette: v as typeof editor.display.palette }),
    ),
    fftSize: select(
      "FFT 窗口",
      editor.display.fftSize,
      fftWindowSizes.map(size => [size, String(size)]),
      (v) =>
        updateDisplay({ fftSize: Number(v) as typeof editor.display.fftSize }),
    ),
    zeroPadding: select("补零倍数", editor.display.zeroPadding, [[1, "1×（较快）"], [2, "2×（默认）"]], (v) => updateDisplay({ zeroPadding: Number(v) as 1 | 2 })),
    spectrumGain: number("显示增益 / dB", editor.display.spectrumGain, -20, 40, (spectrumGain) => updateDisplay({ spectrumGain })),
    frequencyGain: number("高频增益 / dB/dec", editor.display.frequencyGain, 0, 60, (frequencyGain) => updateDisplay({ frequencyGain })),
    minFrequency: number("最低频率 / Hz", editor.display.minFrequency, 0, editor.display.maxFrequency - 1, (minFrequency) => updateDisplay({ minFrequency })),
    maxFrequency: number("最高频率 / Hz", editor.display.maxFrequency, editor.display.minFrequency + 1, 192000, (maxFrequency) => updateDisplay({ maxFrequency })),
    dynamicRange: select(
      "动态范围 / dB",
      editor.display.dynamicRange,
      [
        [60, "60"],
        [80, "80"],
        [100, "100"],
      ],
      (v) =>
        updateDisplay({
          dynamicRange: Number(v) as typeof editor.display.dynamicRange,
        }),
    ),
    tickStep: select("刻度间隔", editor.time.tickStep ?? 0,
      timeTickSteps.map(value => [value, value === 0 ? "自动" : `${value} s`]),
      value => changeEditor({ time: { ...editor.time, tickStep: Number(value) } })),
    wheelZoom: select("滚轮缩放方式", editor.viewport.wheelZoom,
      [["direct", "直接滚轮缩放"], ["modifier", "Ctrl/Cmd + 滚轮缩放"], ["pinch", "仅触摸板捏合缩放"]],
      value => changeEditor({ viewport: { ...editor.viewport, wheelZoom: value as typeof editor.viewport.wheelZoom } })),
    analysisDelayMs: <Input aria-label={t("视窗分析等待 / 毫秒")} type="number" min={0} max={1000} step={10}
      value={editor.viewport.analysisDelayMs} onChange={e => changeEditor({ viewport: { ...editor.viewport, analysisDelayMs: Number(e.target.value) } })} />,
    selectionPadding: <Input aria-label={t("选区聚焦左右留白 / 秒")} type="number" min={0} max={3600} step={0.1}
      value={editor.viewport.selectionPadding} onChange={e => changeEditor({ viewport: { ...editor.viewport, selectionPadding: Number(e.target.value) } })} />,
    playheadFocus: select("无选区时聚焦范围", editor.viewport.playheadFocus,
      [["start", "文件起始到播放头"], ["center", "播放头居中"], ["end", "播放头到文件末尾"]],
      value => changeEditor({ viewport: { ...editor.viewport, playheadFocus: value as typeof editor.viewport.playheadFocus } })),
    pauseOnSelectionChange: <Switch label={t("调整选区或播放头时暂停")} checked={playback.pauseOnSelectionChange}
      onChange={pauseOnSelectionChange => setDraft({ ...draft, playback: { ...playback, pauseOnSelectionChange } })} />,
    followPlayhead: <Switch label={t("播放时视图跟随播放头")} checked={playback.followPlayhead}
      onChange={followPlayhead => setDraft({ ...draft, playback: { ...playback, followPlayhead } })} />,
    pauseOnAnnotationDialog: <Switch label={t("打开新增标注窗口时暂停")} checked={playback.pauseOnAnnotationDialog}
      onChange={pauseOnAnnotationDialog => setDraft({ ...draft, playback: { ...playback, pauseOnAnnotationDialog } })} />,
    format: select(
      "时间格式",
      editor.time.format,
      [
        ["seconds", "秒"],
        ["clock", "时分秒"],
        ["milliseconds", "毫秒"],
      ],
      (v) =>
        changeEditor({
          time: { ...editor.time, format: v as typeof editor.time.format },
        }),
    ),
    precision: select(
      "时间小数位",
      editor.time.precision,
      [
        ["auto", "自动"],
        ["3", "3"],
        ["6", "6"],
      ],
      (v) =>
        changeEditor({
          time: {
            ...editor.time,
            precision: v as typeof editor.time.precision,
          },
        }),
    ),
    playheadColor: color("playheadColor", "播放头颜色"),
    selectionBoundaryColor: color("selectionBoundaryColor", "选区边界颜色"),
    referenceLineColor: color("referenceLineColor", "分隔线颜色"),
    referenceMaxLines: number("分隔线数量上限", editor.references.maxLines, 1, 20, (maxLines) => changeEditor({ references: { ...editor.references, maxLines } })),
    referenceUnit: select("分隔线间隔单位", editor.references.unit,
      [["milliseconds", "毫秒（ms，默认）"], ["seconds", "秒（s）"], ["samples", "采样点"]],
      (unit) => changeEditor({ references: { ...editor.references, unit: unit as typeof editor.references.unit } })),
    bindings: (
      <ShortcutEditor
        value={draft.shortcuts}
        onChange={(shortcuts) => setDraft({ ...draft, shortcuts })}
      />
    ),
    level: select(
      "日志等级",
      draft.logging.level,
      ["TRACE", "DEBUG", "INFO", "WARN", "ERROR"].map((v) => [v, v] as const),
      (v) =>
        setDraft({
          ...draft,
          logging: { ...draft.logging, level: v as typeof draft.logging.level },
        }),
    ),
    retainedFiles: number(
      "保留日志文件数",
      draft.logging.retainedFiles,
      1,
      90,
      (v) =>
        setDraft({ ...draft, logging: { ...draft.logging, retainedFiles: v } }),
    ),
    exportLogs: (
      <>
        <Button
          variant="outline"
          disabled={exporting || !native}
          onClick={async () => {
            setExporting(true);
            const result = await exportLogs();
            setExporting(false);
            if (result.message)
              notify(
                result.ok ? "success" : "error",
                result.message,
                "log-export",
              );
          }}
        >
          {exporting ? <Spinner /> : <Download size={15} />} {t("导出运行日志")}
        </Button>
      </>
    ),
    paths: (
      <>
        <p className="path">{boot.configPath}</p>
        <p className="path">{boot.templatePath}</p>
        <p className="setting-hint">
          {t("通过设置菜单中的“标注模板”管理字段和分组，应用到工作区后即时生效。")}
        </p>
      </>
    ),

  };
  return (
    <Dialog
      open={open}
      onClose={() => onOpenChange(false)}
      busy={saving || exporting || autoSaving}
      className="settings-dialog"
      title={t("设置")}
      description={t("调整应用偏好与键盘快捷方式。")}
      footer={
        <>
          <span
            role="alert"
            className={
              error || conflict ? "settings-error" : "settings-save-hint"
            }
          >
            {error ||
              conflict ||
              (autoSaving
                ? t("正在保存外观…")
                : t("外观与语言自动保存；其余设置点击保存。"))}
          </span>
          <Button
            variant="outline"
            disabled={saving || exporting || autoSaving}
            onClick={() => onOpenChange(false)}
          >
            {t("取消")}
          </Button>
          <Button
            disabled={saving || exporting || autoSaving || !!conflict}
            onClick={() => void save()}
          >
            {saving && <Spinner />}
            {t("保存")}
          </Button>
        </>
      }
    >
      <fieldset disabled={saving} className="settings-content">
        <aside className="settings-nav">
          <SearchInput
            aria-label={t("搜索设置")}
            placeholder={t("搜索设置")}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setFocusedSetting(null); }}
          />
          <nav aria-label={t("设置分类")}>
            {pages.map((p) => (
              <Button
                key={p.id}
                variant="ghost"
                aria-current={
                  !searching && active.id === p.id ? "page" : undefined
                }
                onClick={() => {
                  setPage(p.id);
                  setQuery("");
                  setFocusedSetting(null);
                }}
              >
                <p.icon size={16} />
                <span className="settings-nav-label">
                  {t(pageLabels[p.id])}
                </span>
              </Button>
            ))}
          </nav>
        </aside>
        <section
          className="settings-page"
          ref={pageRef}
          aria-label={searching ? t("搜索结果") : t(pageLabels[active.id])}
        >
          {searching ? (
            <>
              <h3>{t("“{0}”的搜索结果", [query.trim()])}</h3>
              <div className="settings-results">
                {matches.map(([id, targetPage, label]) => (
                  <Button
                    variant="ghost"
                    key={id}
                    className="settings-result"
                    onClick={() => navigate(id, targetPage)}
                  >
                    <span>
                      <span>{t(label)}</span>
                      <small>{t(pageLabels[targetPage])}{settingPrerequisite(id, draft) && ` · ${t(id === "updateUrl" ? "先选择自定义更新源" : (id === "annotationCountMode" || id === "annotationCountFormat") ? "先开启左右条数提示" : id === "autoSelectOrdinal" ? "先开启自动选中标注" : "先开启对应网格线")}`}</small>
                    </span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </Button>
                ))}
                {!matches.length && <p>{t("没有匹配的设置")}</p>}
              </div>
            </>
          ) : (
            <>
              <h3>{t(pageLabels[active.id])}</h3>
              {settingsGroups(active.id).map((group) => (
                <div className="settings-section" key={group.id}>
                  {group.id !== "bindings" && (
                    <div className="settings-section-heading">
                      <h4 className="settings-subtitle">{t(group.title)}</h4>
                      {group.id === "catalogConcurrency" && <Button size="small" variant="outline" onClick={() => setDraft({ ...draft, performance: {} })}>{t("使用建议值")}</Button>}
                    </div>
                  )}
                  <div
                    className={
                      group.id === "bindings"
                        ? undefined
                        : `settings-group ${group.id === "theme" ? "settings-group-bare" : ""}`
                    }
                  >
                    {group.items.filter(([id]) => !settingPrerequisite(id, draft)).map(([id, , label]) => (
                      <section
                        key={id}
                        data-setting={id}
                        data-search-focus={focusedSetting === id || undefined}
                        tabIndex={-1}
                        className={`settings-field ${["bindings", "paths", "annotationReadLocations", "annotationDirectory", "annotationExportDirectory", "appearancePreview", "fileStatusIcons", "markerIcon", "theme", "appInfo", "updateUrl"].includes(id) ? "settings-field-wide" : ""}`}
                        aria-label={t(label)}
                      >
                        {id !== "bindings" && id !== "theme" && id !== "appInfo" && (
                          <div className="settings-field-label">
                            {t(label)}
                            {id === "checkUpdates" && <p className="setting-hint">{t("自动检查只提醒，安装前会验证更新包签名。")}</p>}
                            {id === "selectionArrowKeys" && <p className="setting-hint">{t("← / → 调整起点，Shift + ← / → 调整终点。无选区或关闭时，左右键移动播放头。聚焦抓手后，Shift 加速 10 倍。")}</p>}
                            {id === "wheelZoom" && <p className="setting-hint">{t("以鼠标所在时间为中心缩放；触摸板捏合缩放，横向滑动平移，纵向滑动浏览通道。Shift + 滚轮平移。")}</p>}
                            {id === "analysisThreads" && <p className="setting-hint">{t("0 为自动（本机 {0}）；1 为单线程。最多 16 且不超过本机逻辑核心数。增加线程可加速首次 FFT，同时增加 CPU、内存及磁盘占用；保存后下次分析生效。", [Math.max(1, Math.min(4, capabilities.logicalProcessors - 2))])}</p>}
                            {id === "analysisDelayMs" && <p className="setting-hint">{t("停止移动后等待的时间，0 为立即分析；不包含音频计算和绘制耗时。")}</p>}
                            {id === "selectionPadding" && <p className="setting-hint">{t("0 表示选区铺满绘图区；大于 0 时左右各增加指定秒数，遇文件边界截断。")}</p>}
                            {id === "playheadFocus" && <p className="setting-hint">{t("有选区时优先聚焦选区。播放头居中保留当前视图时长，靠近文件边界时保持范围在文件内。")}</p>}
                            {id === "deselectOnRepeatClick" && <p className="setting-hint">{t("适用于绘图区的标注标签和标注表格行。")}</p>}
                            {id === "autoSelectOrdinal" && <p className="setting-hint">{t("按标注表序号选择。条数不足时选中第一条。")}</p>}
                            {id === "selectionChannel" && <p className="setting-hint">{t("多通道选区包含此通道时才能新增标注；单通道文件始终使用 CH1。标注仍按文件保存，不写入通道列。")}</p>}
                            {id === "fileListContextRows" && <p className="setting-hint">{t("点击靠近底部的文件时，在下方留出后续文件。默认 3 行，设为 0 关闭。")}</p>}
                            {id === "fileStatusIconSize" && <p className="setting-hint">{t("默认 16px，可设置 12–24px；上限保留文件行内留白。")}</p>}
                            {id === "pauseOnSelectionChange" && <p className="setting-hint">{t("关闭时，当前播放继续；新选区或位置将在暂停、停止或播放结束后用于下次播放。")}</p>}
                            {id === "pauseOnAnnotationDialog" && <p className="setting-hint">{t("关闭时，新增标注窗口保留当前播放；编辑已有标注仍暂停。")}</p>}
                            {id === "catalogConcurrency" && <p className="setting-hint">{t("读取文件时长与标注摘要；目录扫描和索引登记保持单路。建议 {0}。", [capabilities.recommended.catalogConcurrency])}</p>}
                            {id === "checkConcurrency" && <p className="setting-hint">{t("并行读取并检查标注文件。建议 {0}。", [capabilities.recommended.checkConcurrency])}</p>}
                            {id === "repairPreflightConcurrency" && <p className="setting-hint">{t("并行读取转换预检；备份和实际转换逐个执行。建议 {0}。", [capabilities.recommended.repairPreflightConcurrency])}</p>}
                            {id === "repairPreflightConcurrency" && <p className="setting-hint">{t("检测到 {0} 个逻辑处理器，后台并发范围 1–{1}。各项共享线程池，为音频预留容量；磁盘繁忙时可降低并发。", [capabilities.logicalProcessors, capabilities.maxConcurrency])}</p>}
                            {id === "checksMaxIssues" && <p className="setting-hint">{t("默认 1000，最多 50000 项；保存后重新检查生效。数量越大，内存占用越高。")}</p>}
                            {id === "annotationReadLocations" && <p className="setting-hint">{t("按顺序查找，多个匹配时提示冲突。深度 0 仅当前目录，最多 16 层、8 个位置。")}</p>}
                            {id === "annotationExportConcurrency" && <p className="setting-hint">{t("默认 4，最多 8；磁盘繁忙或网络目录可降低并发。每路最多使用 8 MiB 文件缓冲，下一次导出生效。")}</p>}
                            {id === "annotationExportDepth" && <p className="setting-hint">{t("默认保留最近 1 层父目录，不含工作区根目录；0 为平铺，最多 16 层，不足时取实际层级。")}</p>}
                            {id === "annotationExportDirectory" && <p className="setting-hint">{t("可导出当前工作区中新增或编辑过的标注文件，也可导出全部。每次导出均创建独立副本目录。")}</p>}
                            {id === "annotationDirectory" && <p className="setting-hint">{t("新增标注文件默认保存在音频旁。指定输出目录后，从其他位置读取的标注会在编辑保存时写出副本；之后继续编辑该副本。")}</p>}
                            {id === "referenceMaxLines" && <p className="setting-hint">{t("默认保留最近 2 条，最多 20 条；达到上限时删除最旧的一条。切换文件或工作区后清空。")}</p>}
                            {id === "selectionBoundaryColor" && <p className="setting-hint">{t("选区覆盖色随边界颜色同步，保持半透明。")}</p>}
                            {id === "analysisBudget" && <p className="setting-hint">{t("共享于最近文件的频谱与波形分析缓存，保存后生效。增大可加速回访与平移，不减少首次 FFT 计算；不改变频谱清晰度。")}</p>}
                            {id === "budget" && <p className="setting-hint">{t("控制整段解码缓存；超过上限自动分块读取。保存后重新打开音频生效。")}</p>}
                            {id === "saveTimePrecision" && (
                              <p className="setting-hint">
                                {t(
                                  "以秒写入标注文件；默认保留 3 位小数。采样点精度按源采样率决定小数位，未改动的历史时间保持原样。",
                                )}
                              </p>
                            )}
                            {id === "appearanceProfile" && (
                              <p className="setting-hint">
                                {t(
                                  "浅色和深色独立保存；未启用的主题只在下方预览。",
                                )}
                              </p>
                            )}
                            {id === "exportLogs" && (
                              <p className="setting-hint">
                                {t("导出最近 5 个日志文件，最多 16 MiB。")}
                              </p>
                            )}
                          </div>
                        )}
                        <div className="settings-field-control">
                          {controls[id]}
                        </div>
                      </section>
                    ))}
                  </div>
                  {group.id === "statisticsMaxFiles" && (
                    <p className="setting-hint">{t("默认 50000 个文件，可设置 1–500000；默认 4 个分组字段，可设置 1–12。保存后生效；增加范围或字段可能需要更长时间，结果容量仍有独立限制。")}</p>
                  )}
                  {group.id === "level" && (
                    <p className="setting-hint">{t("日志等级与保留数量重启生效；不记录音频、标签正文或凭证。")}</p>
                  )}
                  {group.id === "exportLogs" && <p className="path">{boot.logPath}</p>}
                </div>
              ))}

            </>
          )}
        </section>
      </fieldset>
    </Dialog>
  );
}
