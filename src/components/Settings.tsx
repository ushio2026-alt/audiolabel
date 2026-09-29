import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Palette,
  AudioLines,
  Keyboard,
  ScrollText,
  FileJson2,
  SlidersHorizontal,
  Waves,
  Download,
  ArrowRight,
} from "lucide-react";
import { t, getLocale, setLocale, type Locale } from "../lib/i18n";
import { SearchInput } from "./ui/search-input";
import { Combobox } from "./ui/combobox";
import {
  appearanceSettings,
  appearanceVariables,
  updateThemeAppearance,
  type Theme,
} from "../features/settings/appearance";
import { LivePreferences } from "../features/settings/live-preferences";
import { useTheme } from "../features/settings/use-theme";
import { ThemeChoices } from "../features/settings/ThemeChoices";
import { Spinner } from "./ui/spinner";
import { Button } from "./ui/button";
import { Dialog, Input, Select, Checkbox, Textarea } from "./ui/controls";
import { ShortcutEditor } from "../features/settings/ShortcutEditor";
import {
  editorDefaults,
  pageLabels,
  searchSettings,
  settingItems,
  settingGroupStarts,
  type SettingId,
  type SettingsPage,
} from "../features/settings/settings-model";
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
  { id: "drawing", icon: Waves },
  { id: "shortcuts", icon: Keyboard },
  { id: "logs", icon: ScrollText },
  { id: "advanced", icon: FileJson2 },
];
export function Settings({
  open,
  onOpenChange,
  boot,
  onSave,
}: {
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
    [language, setLanguage] = useState<Locale>(getLocale),
    [advanced, setAdvanced] = useState("");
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
      setDraft(structuredClone(boot.config));
      setProfile(
        boot.config.workspace.theme === "system"
          ? systemTheme
          : boot.config.workspace.theme,
      );
      setLanguage(getLocale());
      setAdvanced(
        JSON.stringify(
          { providers: boot.config.providers, sources: boot.config.sources },
          null,
          2,
        ),
      );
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
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
    const timer = setTimeout(() => setFocusedSetting(null), 1200);
    return () => clearTimeout(timer);
  }, [focusedSetting, open]);
  const navigate = (id: SettingId, targetPage: SettingsPage) => {
    setQuery("");
    setPage(targetPage);
    setFocusedSetting(id);
  };
  const editor = editorDefaults(draft),
    conflict = shortcutError(draft.shortcuts),
    matches = searchSettings(query);
  const active = pages.find((p) => p.id === page)!;
  const searching = !!query.trim();
  const changeEditor = (patch: Partial<NonNullable<AppConfig["editor"]>>) =>
    setDraft((d) => ({ ...d, editor: { ...editorDefaults(d), ...patch } }));
  const save = async () => {
    if (conflict) {
      setError(conflict);
      return;
    }
    let extensions: Pick<AppConfig, "providers" | "sources">;
    try {
      extensions = JSON.parse(advanced);
      if (
        !extensions ||
        !Array.isArray(extensions.providers) ||
        !Array.isArray(extensions.sources)
      )
        throw new Error();
    } catch {
      setError(t("JSON 格式无效，请检查逗号、引号与括号。"));
      setPage("advanced");
      setQuery("");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await onSave({
        ...draft,
        providers: extensions.providers,
        sources: extensions.sources,
      });
      if (result.ok) {
        setLocale(language);
        onOpenChange(false);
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
      | "waveBackground"
      | "spectrumBackground"
      | "waveGridColor"
      | "spectrumGridColor",
    label: string,
  ) => (
    <ColorSetting
      label={t(label)}
      shortLabel=""
      token={key.endsWith("Background") ? "--canvas" : "--grid"}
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
    <Combobox
      id={key}
      label={t(label)}
      placeholder={t("系统默认")}
      maxLength={100}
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
      <Checkbox
        label={t("启用")}
        checked={appearance.reducedMotion}
        onChange={(v) => changeAppearance({ reducedMotion: v })}
      />
    ),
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
    leftWidth: number("左侧栏宽度", draft.workspace.leftWidth, 180, 400, (v) =>
      setDraft({ ...draft, workspace: { ...draft.workspace, leftWidth: v } }),
    ),
    rightWidth: number(
      "右侧栏宽度",
      draft.workspace.rightWidth,
      240,
      480,
      (v) =>
        setDraft({
          ...draft,
          workspace: { ...draft.workspace, rightWidth: v },
        }),
    ),
    autoAdvance: (
      <Checkbox
        label={t("启用")}
        checked={draft.workspace.autoAdvance}
        onChange={(v) =>
          setDraft({
            ...draft,
            workspace: { ...draft.workspace, autoAdvance: v },
          })
        }
      />
    ),
    mode: select(
      "默认绘制视图",
      editor.mode,
      [
        ["waveform", "波形"],
        ["spectrum", "频谱"],
        ["both", "多视图"],
      ],
      (v) => changeEditor({ mode: v as typeof editor.mode }),
    ),
    snap: (
      <Checkbox
        label={t("启用")}
        checked={editor.snap}
        onChange={(v) => changeEditor({ snap: v })}
      />
    ),
    markers: (
      <Checkbox
        label={t("启用")}
        checked={editor.markers}
        onChange={(v) => changeEditor({ markers: v })}
      />
    ),
    budget: number(
      "解码缓存上限 / MiB",
      draft.audio.maxDecodedMiB,
      16,
      1024,
      (v) =>
        setDraft({ ...draft, audio: { ...draft.audio, maxDecodedMiB: v } }),
    ),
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
      <Checkbox
        label={t("启用")}
        checked={editor.display.waveGrid}
        onChange={(v) => updateDisplay({ waveGrid: v })}
      />
    ),
    spectrumGrid: (
      <Checkbox
        label={t("启用")}
        checked={editor.display.spectrumGrid}
        onChange={(v) => updateDisplay({ spectrumGrid: v })}
      />
    ),
    frequencyScale: select(
      "频率刻度",
      editor.display.frequencyScale,
      [
        ["linear", "线性频率"],
        ["log", "对数频率"],
      ],
      (v) => updateDisplay({ frequencyScale: v as "linear" | "log" }),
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
      [
        [1024, "1024"],
        [2048, "2048"],
        [4096, "4096"],
        [8192, "8192"],
      ],
      (v) =>
        updateDisplay({ fftSize: Number(v) as typeof editor.display.fftSize }),
    ),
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
          {t("模板字段、默认值和时间规则修改后重启生效。")}
        </p>
      </>
    ),
    extensions: (
      <Textarea
        aria-label={t("扩展配置（预留）")}
        className="settings-json"
        spellCheck={false}
        value={advanced}
        onChange={(e) => setAdvanced(e.target.value)}
      />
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
            onChange={(e) => setQuery(e.target.value)}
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
                      <small>{t(pageLabels[targetPage])}</small>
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
              {settingItems
                .filter((i) => i[1] === active.id)
                .map(([id, , label]) => (
                  <Fragment key={id}>
                    {settingGroupStarts[id] && (
                      <h4 className="settings-subtitle">
                        {t(settingGroupStarts[id])}
                      </h4>
                    )}
                    <section
                      data-setting={id}
                      data-search-focus={focusedSetting === id || undefined}
                      tabIndex={-1}
                      className={`settings-field ${["bindings", "paths", "extensions", "appearancePreview", "theme"].includes(id) ? "settings-field-wide" : ""}`}
                      aria-label={t(label)}
                    >
                      {id !== "bindings" && id !== "theme" && (
                        <div className="settings-field-label">
                          {t(label)}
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
                  </Fragment>
                ))}
              {active.id === "logs" && (
                <>
                  <p className="setting-hint">
                    {t(
                      "日志等级与保留数量重启生效；不记录音频、标签正文或凭证。",
                    )}
                  </p>
                  <p className="path">{boot.logPath}</p>
                </>
              )}
            </>
          )}
        </section>
      </fieldset>
    </Dialog>
  );
}
