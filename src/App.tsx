import { UpdateDialog } from "./features/updates/UpdateDialog";
import { defaultUpdates, UpdateSession } from "./features/updates/update-session";
import { automaticUpdates, updateClient } from "./features/updates/update-client";
import { displayPath, numberedFileName } from "./lib/path-display";
import { AnnotationTimingBar } from "./features/workbench/AnnotationTimingBar";
import { WorkspaceImportProgress } from "./features/workbench/WorkspaceImportProgress";
import { AnnotationHistory } from "./features/workbench/AnnotationHistory";
import { BetweenVerticalStart } from "lucide-react";
import configDefaults from "../config/defaults.json";
import type { CheckResult } from "./features/checks/checks-session";
import { bindMenuShortcuts, blockMenus, menuLeaves } from "./components/ui/Menubar";
import { QuickAnnotations } from "./features/quick-annotations/QuickAnnotations";
import { quickAnnotationError } from "./features/quick-annotations/quick-annotations";
import { AnnotationFilePreview } from "./features/workbench/AnnotationFilePreview";
import { TemplateManager } from "./features/templates/TemplateManager";
import { templateKey } from "./features/templates/template-model";
import { useFileDrop } from "./features/session/use-file-drop";
import { PomodoroCollection } from "./features/pomodoro/pomodoro-collection";
import { focusStorage } from "./features/pomodoro/pomodoro-adapter";
import { PomodoroPane, focusNotice } from "./features/pomodoro/PomodoroPane";
import { useTheme } from "./features/settings/use-theme";
import { LivePreferences } from "./features/settings/live-preferences";
import { defaultPlaybackPreferences } from "./features/timeline/playback-preferences";
import { editorDefaults } from "./features/settings/settings-model";
import { matchAfterSave, type StatisticsMatch } from "./features/statistics/statistics-session";
import { invoke } from "@tauri-apps/api/core";
import { resolveBindings } from "./features/shortcuts/shortcuts";
import {
  KeyboardActions,
  ShortcutProvider,
} from "./features/shortcuts/ShortcutContext";
import { ListeningSession, maxGainDb } from "./features/timeline/listening-session";
import { updatePlaybackView } from "./features/timeline/playback-view";
import { HoverCard } from "./components/ui/hover-card";
import { t, useLocale } from "./lib/i18n";
import { AppearanceRoot } from "./features/settings/AppearanceRoot";
import { updateViewport } from "./features/timeline/viewport-state";
import {
  useRecentSources,
  groupRecentSources,
  type RecentSource,
} from "./features/session/recent-sources";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AudioLines,
  FolderOpen,
  History,
  Cloud,
  Settings as SettingsIcon,
  Plus,
  X,
  FileAudio2,
  PanelBottomClose,
  PanelBottomOpen,
  BarChart3,
  MousePointer2,
  Hand,
  Magnet,
  Tag,
  Undo2,
  Redo2,
  SearchCheck,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { DrawingViewSelect } from "./features/timeline/DrawingViewSelect";
import {
  IconButton,
  Panel,
  TooltipProvider,
} from "./components/ui/controls";
import { Dropdown } from "./components/ui/Dropdown";
import {
  ResizablePanelGroup,
  ResizablePanel,
  CollapsiblePanel,
  ResizableHandle,
  usePanelRef,
} from "./components/ui/resizable";
import { SidebarTab, SidebarTabStrip } from "./features/workbench/SidebarTab";
import { SidebarTabs, tabsToClose, type CloseTabs } from "./features/workbench/sidebar-tabs";
import { Tabs, TabsContent } from "./components/ui/tabs";
import { AlertDialog, AlertDialogCancel } from "./components/ui/alert-dialog";
import { Toaster } from "./components/ui/sonner";
import { Spinner } from "./components/ui/spinner";
import { dismissNotice, notify, useNotice } from "./features/notifications/notifications";
import { Settings } from "./components/Settings";
import { AnnotationSession } from "./features/session/annotation-session";
import { AnnotationExportSession } from "./features/annotation-export/export-session";
import { WorkspaceSession, workspaceKey } from "./features/session/workspace-session";
import { AnnotationDialog } from "./features/workbench/AnnotationDialog";
import { AnnotationTable } from "./features/workbench/AnnotationTable";
import { FilePanel } from "./features/workbench/FilePanel";
import { TitleBar } from "./features/workbench/TitleBar";
import { StatusBar } from "./features/workbench/StatusBar";
const StatisticsPane = lazy(() =>
  import("./features/statistics/StatisticsPane").then((m) => ({
    default: m.StatisticsPane,
  })),
);
const ChecksPane = lazy(() => import("./features/checks/ChecksPane").then(m => ({ default: m.ChecksPane })));
const SearchDialog = lazy(() =>
  import("./features/workbench/SearchDialog").then((m) => ({
    default: m.SearchDialog,
  })),
);
import { fileStatuses } from "./features/workbench/file-status";
import { OpeningSpectrum } from "./features/timeline/viewport-analysis";
import { Timeline, type TimelineHandle } from "./features/timeline/Timeline";
import {
  MonitoringControls,
  type MonitoringHandle,
} from "./features/timeline/MonitoringControls";
import { RmsControl } from "./features/timeline/RmsControl";
import { DisplaySettings } from "./features/timeline/DisplaySettings";
import {
  defaultDisplay,
  defaultTimeDisplay,
} from "./features/timeline/display-model";
import type { ViewMode } from "./features/timeline/AudioCanvas";
import type { Range } from "./features/timeline/model";
import type { AppMenu } from "./features/platform/NativeMenus";
import { MigrationRecoveryDialog } from "./features/templates/TemplateMigrationDialog";
import { client, native, errorText } from "./lib/desktop";
import type { FileNeighbor } from "./features/workbench/file-navigation";
import type { Row } from "./lib/contracts";
const emptyRows: Row[] = [];
const listFileApplications = (fileId: string) => invoke<import("./features/workbench/OpenWithMenu").FileApplication[]>("file_applications", {fileId});
export default function App() {
  const locale = useLocale();
  const [navigation, setNavigation] = useState<{tabId: string; neighbor: FileNeighbor}>();
  const neighborRef = useRef<FileNeighbor>(undefined);
  const receiveFileOrder = useCallback((tabId: string, neighbor: FileNeighbor) => {
    neighborRef.current = neighbor;
    setNavigation({tabId, neighbor});
  }, []);
  const session = useMemo(() => new AnnotationSession(client, id => neighborRef.current?.(id, 1)), []);
  const openingSpectrum = useMemo(() => new OpeningSpectrum(client), []);
  useEffect(() => () => openingSpectrum.dispose(), [openingSpectrum]);
  const workspace = useMemo(
    () => new WorkspaceSession(client, session, openingSpectrum.prepare),
    [session, openingSpectrum],
  );
  const annotationExport = useMemo(() => new AnnotationExportSession(client, async () => {
    const directory = await open({ directory: true, multiple: false, title: t("标注导出目录") });
    return typeof directory === "string" ? directory : null;
  }, key => workspace.getSnapshot().tabs.some(tab => workspaceKey(tab) === key)), [workspace]);
  const exportingAnnotations = useSyncExternalStore(annotationExport.subscribe, annotationExport.getSnapshot);
  const [statisticsMatches, setStatisticsMatches] = useState<Record<string, StatisticsMatch>>({});
  const syncSavedMatch = useEffectEvent((id: string, fileId: string, rows: readonly Row[], date: ReturnType<WorkspaceSession["recordAnnotation"]>) => {
    const selected = statisticsMatches[id];
    if (!selected) return;
    const update = (modifiedMs?: number | null) => {
      setStatisticsMatches(matches => {
        const match = matches[id];
        if (match?.conditions !== selected.conditions) return matches;
        const next = matchAfterSave(match, fileId, rows, modifiedMs);
        return next === match ? matches : { ...matches, [id]: next };
      });
    };
    // Reuse the workspace's ordered mtime read only for date-filtered matches.
    if (selected.dateRange) void date?.then(update);
    else update();
  });
  const pomodoro = useMemo(() => new PomodoroCollection(focusStorage, focusNotice, (id, message) => notify("error",message,`pomodoro-storage-${id}`)), []);
  useEffect(() => {
    void pomodoro.initialize().catch(() => notify("error",t("专注记录读取失败，请重试"),"pomodoro-load"));
    const timer = window.setInterval(pomodoro.tick, 1000);
    const unsubscribe = session.onSaved((event, rows) => {
      const date = workspace.recordAnnotation(event.fileId);
      const current = workspace.getSnapshot();
      if (current.activeId && rows) syncSavedMatch(current.activeId, event.fileId, rows, date);
      pomodoro.recordSave(current.tabs.find(tab => tab.id === current.activeId), event.fileId, event.added, event.edited, event.deleted);
    });
    return () => { clearInterval(timer); unsubscribe(); };
  }, [pomodoro, session, workspace]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const work = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
  useEffect(() => { workspace.resume(); return () => workspace.dispose(); }, [workspace]);
  const { boot, active, opened, draft, error, selection, selected } = state;
  const listening = useMemo(
    () =>
      new ListeningSession(client, (value) =>
        updatePlaybackView({ speed: value.speed, muted: value.muted }),
      ),
    [],
  );
  useEffect(() => {
    if (active) listening.update({ mutedChannels: 0, soloChannels: 0 });
  }, [active?.id, listening]);
  const tab = work.tabs.find((t) => t.id === work.activeId);
  const [fileShortcutTarget, setFileShortcutTarget] = useState<{ tabId: string; fileId: string }>();
  const requestedPlayback = useRef(false);
  const [annotationNavigation, setAnnotationNavigation] = useState(0);
  const timeline = useRef<TimelineHandle>(null),
    monitoring = useRef<MonitoringHandle>(null);
  const [templatesOpen,setTemplatesOpen]=useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<"general" | "audio" | "about">("general");
  const [settings, setSettings] = useState(false),
    [search, setSearch] = useState(false),
    [deleteConfirm, setDeleteConfirm] = useState(false);
  const [left, setLeft] = useState(true),
    [right, setRight] = useState(true),
    [bottom, setBottom] = useState(true);
  const [section, setSection] = useState<"files" | "history" | "remote">(
    "files",
  );
  const statisticsTabs = useMemo(() => new SidebarTabs(), []);
  const statisticsPages = useSyncExternalStore(
    statisticsTabs.subscribe,
    statisticsTabs.getSnapshot,
  );
  const [closePomodoroIds, setClosePomodoroIds] = useState<string[]>([]);
  const [closingRightPages, setClosingRightPages] = useState(false);
  const openStatistics = () => { setRight(true); statisticsTabs.open(); };
  const openChecks = () => { setRight(true); statisticsTabs.open("checks"); };
  const locateCheck = async (issue: CheckResult) => {
    const workspaceId = tab?.id;
    if (!workspaceId || locked) return;
    const result = await workspace.openFile(workspaceId, issue.fileId);
    const current = session.getSnapshot();
    if (!result || workspace.getSnapshot().activeId !== workspaceId || current.active?.id !== issue.fileId) return;
    if (issue.row !== null) {
      if (!current.opened?.document) throw new Error(current.opened?.documentError || t("无法读取标注文件"));
      if (current.opened?.document?.revision !== issue.revision) throw new Error(t("标注文件已变化，请重新检查后定位。"));
      session.select(issue.row);
      requestAnimationFrame(() => {
        if (workspace.getSnapshot().activeId === workspaceId && session.getSnapshot().active?.id === issue.fileId) timeline.current?.zoomSelection();
      });
    }
  };
  const openPomodoro = () => {
    setRight(true);
    void pomodoro.create().then(page => statisticsTabs.restore(page)).catch(() => notify("error",t("专注记录读取失败，请重试"),"pomodoro-load"));
  };
  const finishClosingRightPages = async (ids: string[]) => {
    setClosingRightPages(true);
    try {
      for (const id of ids) {
        if (await pomodoro.close(id)) statisticsTabs.close(id);
      }
      setClosePomodoroIds([]);
    } finally {
      setClosingRightPages(false);
    }
  };
  const closeRightPages = (id: string, scope: CloseTabs) => {
    if (closingRightPages) return;
    const ids = tabsToClose(statisticsTabs.getSnapshot().tabs, id, scope);
    if (ids.some(id => pomodoro.get(id)?.getSnapshot().active)) {
      setClosePomodoroIds(ids);
    } else {
      void finishClosingRightPages(ids);
    }
  };
  const statisticsMatch = tab ? statisticsMatches[tab.id] : undefined;
  const clearStatisticsMatch = useCallback(
    () => {
      if (!tab) return;
      setStatisticsMatches(current => {
        const next = { ...current };
        delete next[tab.id];
        return next;
      });
    },
    [tab?.id],
  );
  const syncStatisticsMatch = useCallback((previous: StatisticsMatch, next: StatisticsMatch) => {
    // A late report must not restore a cleared or superseded selection.
    setStatisticsMatches(current => current[previous.workspaceId] === previous
      ? { ...current, [previous.workspaceId]: next }
      : current);
  }, []);
  const applyStatisticsMatch = useCallback((value: StatisticsMatch) => {
    setStatisticsMatches(current => ({ ...current, [value.workspaceId]: value }));
    setSection("files");
    setLeft(true);
    setBottom(true);
  }, []);
  useEffect(() => {
    // A match is an explicit per-workspace selection, independent of panel and
    // statistics-job lifecycles. Only release snapshots for closed workspaces.
    const openIds = new Set(work.tabs.map(tab => tab.id));
    setStatisticsMatches(current => {
      const entries = Object.entries(current).filter(([id]) => openIds.has(id));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
  }, [work.tabs]);
  const matchedFiles = useMemo(
    () =>
      statisticsMatch?.workspaceId === tab?.id
        ? new Set(statisticsMatch?.fileIds)
        : undefined,
    [statisticsMatch, tab?.id],
  );
  const [analysisVersion, setAnalysisVersion] = useState<number>();
  const [drawingSettingsOpen, setDrawingSettingsOpen] = useState(false);
  const sizes = useRef({ left: configDefaults.workspace.leftWidth, right: configDefaults.workspace.rightWidth, table: configDefaults.workspace.annotationHeight });
  const leftPanel = usePanelRef();
  const rightPanel = usePanelRef();
  const bottomPanel = usePanelRef();
  const restoreLayout = () => {
    sizes.current = { left: configDefaults.workspace.leftWidth, right: configDefaults.workspace.rightWidth, table: configDefaults.workspace.annotationHeight };
    leftPanel.current?.resize(sizes.current.left);
    rightPanel.current?.resize(sizes.current.right);
    bottomPanel.current?.resize(sizes.current.table);
    setLeft(true);
    setRight(true);
    setBottom(true);
  };
  const [pickerError, setPickerError] = useState(""),
    [picking, setPicking] = useState(false);
  const [hasWaveform, setHasWaveform] = useState(true);
  const [channelControlsHost, setChannelControlsHost] = useState<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<"select" | "pan">("select");
  const [snapReferences, setSnapReferences] = useState(true);
  const [savingPreference, setSavingPreference] = useState(false);
  const editor = useMemo(() => boot && editorDefaults(boot.config), [boot?.config]);
  const mode = editor?.mode ?? "waveform";
  const snap = editor?.snap ?? true;
  const markers = editor?.markers ?? true;
  const display = editor?.display ?? defaultDisplay;
  const timeDisplay = editor?.time ?? defaultTimeDisplay;
  const playbackPreferences = { ...defaultPlaybackPreferences, ...boot?.config.playback };
  const preferences = useMemo(() => new LivePreferences(
    () => session.getSnapshot().boot!.config,
    config => session.configure(config),
    (busy, message) => {
      setSavingPreference(busy);
      if (message) notify("error", message, "workspace-preferences");
    },
  ), [session]);
  useEffect(() => () => preferences.dispose(), [preferences]);
  const setMode = (mode: ViewMode) => preferences.change({ mode });
  const timelineLocked = state.phase !== "idle" || work.busy || !!work.reloadingId || picking || state.configuring || (!!draft && draft.mode !== "timing");
  const locked =
      state.phase !== "idle" ||
      work.busy ||
      !!work.reloadingId ||
      picking ||
      state.configuring ||
      !!draft,
    ready = !!opened?.document && !locked,
    canAnnotate = ready && boot?.templateBound !== false,
    canAddAnnotation = canAnnotate && selection[1] > selection[0];
  const tabId = tab?.id;
  const navigateFile = useCallback((fileId?: string) => {
    if (!tabId || !fileId || locked) return;
    // Release the old control so its native key handling cannot steal the next shortcut.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    requestedPlayback.current = false;
    setFileShortcutTarget({ tabId, fileId });
    return workspace.openFile(tabId, fileId);
  }, [locked, tabId, workspace]);
  const filePanelActions = useMemo<Pick<React.ComponentProps<typeof FilePanel>,
    "onOpen" | "onExternal" | "onReveal" | "onDeleteAnnotation" | "onRemove" | "onChange"> | undefined>(() => tabId ? ({
    onOpen: file => navigateFile(file.id),
    onExternal: native ? (file, choose, application) => invoke<void>("open_file_with", { fileId: file.id, choose, application, locale }) : undefined,
    onReveal: native ? file => {
      setPickerError("");
      void client.revealFile(file.id).catch(error => setPickerError(errorText(error)));
    } : undefined,
    onDeleteAnnotation: (fileId, plan) => workspace.deleteAnnotationFile(tabId, fileId, plan),
    onRemove: (file, neighborId) => workspace.removeFile(tabId, file.id, neighborId),
    onChange: value => workspace.updateTab(value),
  }) : undefined, [locale, navigateFile, tabId, workspace]);
  const [updates] = useState(() => new UpdateSession(updateClient, version =>
    notify("info", t("发现新版本 {0}，点击标题栏的更新按钮查看详情。", [`v${version}`]), "app-update"), automaticUpdates));
  const updateOpen = useSyncExternalStore(updates.subscribe, () => updates.getSnapshot().open);
  useEffect(() => { if (updateOpen) dismissNotice("app-update"); }, [updateOpen]);
  const updateBadge = useSyncExternalStore(updates.subscribe, () => updates.getSnapshot().badge);
  const installing = useSyncExternalStore(updates.subscribe, () => updates.getSnapshot().phase === "installing");
  const updatePrefs = boot?.config.updates ?? defaultUpdates;
  const started = useRef(false);
  useEffect(() => {
    if (!boot) return;
    updates.configure(updatePrefs, !started.current);
    started.current = true;
  }, [!!boot, updates, updatePrefs]);
  useEffect(() => () => { started.current = false; updates.dispose(); }, [updates]);
  const shortcutModal = updateOpen || search || settings || templatesOpen || previewOpen || deleteConfirm || closePomodoroIds.length > 0 || closingRightPages;
  useEffect(() => {
    if (!fileShortcutTarget || work.busy || state.phase === "loading") return;
    if (requestedPlayback.current && !timelineLocked && !shortcutModal && !work.error &&
        active?.id === fileShortcutTarget.fileId && tab?.id === fileShortcutTarget.tabId &&
        document.activeElement === document.body) {
      timeline.current?.play();
    }
    requestedPlayback.current = false;
    setFileShortcutTarget(undefined);
  }, [fileShortcutTarget, work.busy, work.error, state.phase, timelineLocked, shortcutModal, active?.id, tab?.id]);
  const rows = opened?.document?.rows ?? emptyRows;
  const statuses = useMemo(
    () => fileStatuses(tab?.files ?? [], state.counts, state.fileErrors),
    [tab?.files, state.counts, state.fileErrors],
  );
  const onView = useCallback(
    (v: Range) => {
      updateViewport(v);
      workspace.updateView(v);
    },
    [workspace],
  );
  const selectAndReveal = useCallback((index: number, toggle = false) => {
    session.select(index, toggle);
    const result = session.getSnapshot();
    if (result.selected !== index) return;
    timeline.current?.revealAnnotation(result.selection);
    setAnnotationNavigation(version => version + 1);
  }, [session]);
  const deselectOnRepeatClick = boot?.config.annotation?.deselectOnRepeatClick ?? false;
  const selectClickedAnnotation = useCallback(
    (i: number) => selectAndReveal(i, deselectOnRepeatClick),
    [selectAndReveal, deselectOnRepeatClick],
  );
  const edit = useCallback((i: number) => { session.select(i); session.beginEdit(i); }, [session]);
  const editTiming = useCallback((index: number, range: Range) => session.editTiming(index, range), [session]);
  const add = useCallback(() => session.beginEdit(), [session]);
  const selectChannels = useCallback((channels: number[], fileId: string, wholeTracks?: boolean) => session.setSelectionChannels(channels, fileId, state.audioVersion, wholeTracks), [session, state.audioVersion]);
  const selectTime = useCallback(
    (v: Range, channels?: number[]) => session.setSelection(v, channels),
    [session],
  );
  const {
    recent,
    rememberDirectory,
    clear: clearRecent,
    refresh: refreshRecent,
  } = useRecentSources(active, setPickerError);
  const recentGroups = groupRecentSources(recent);
  const recentMenuSources = [...recentGroups.directories, ...recentGroups.files];
  const openRecent = async (source: RecentSource) => {
    setPicking(true);
    try {
      const success = await workspace.openRecentSource(source);
      if (success && source.kind === "directory")
        await rememberDirectory(source.path, source.name);
      setSection("files");
      setLeft(true);
    } catch (error) {
      setPickerError(errorText(error));
    } finally {
      setPicking(false);
    }
  };
  const openSource = useCallback(
    async (directory = false) => {
      if (
        workspace.getSnapshot().busy ||
        session.getSnapshot().draft ||
        session.getSnapshot().phase !== "idle"
      )
        return;
      setPicking(true);
      setPickerError("");
      try {
        const chosen = native
          ? await open({
              directory,
              multiple: !directory,
              filters: directory
                ? []
                : [{ name: t("WAV 音频"), extensions: ["wav", "WAV"] }],
            })
          : [];
        if (native && chosen === null) return;
        const paths = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
        const base = paths[0]
          ?.replace(/[\\/]+$/, "")
          .split(/[\\/]/)
          .at(-1);
        const name = base
          ? `${base}${paths.length > 1 ? t(" 等 {0} 个文件", [paths.length]) : ""}`
          : t("演示工作区 {0}", [workspace.getSnapshot().tabs.length + 1]);
        setPicking(false);
        const success = await workspace.openSource(paths, name);
        if (success && directory)
          await rememberDirectory(paths[0] ?? `demo-directory/${name}`, name);
        setSection("files");
        setLeft(true);
      } catch (e) {
        setPickerError(errorText(e));
      } finally {
        setPicking(false);
      }
    },
    [workspace, session, rememberDirectory],
  );
  const fileDropTarget = useRef<HTMLDivElement>(null);
  const dropping = useRef(false);
  const dropFiles = async (paths: string[]) => {
    if (locked || dropping.current) return;
    dropping.current = true;
    setPickerError("");
    try {
      const base = paths[0].replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? t("本地文件");
      const name = paths.length > 1 ? t("{0} 等 {1} 项", [base, paths.length]) : base;
      if (await workspace.openSource(paths, name)) {
        await refreshRecent();
        setSection("files");
        setLeft(true);
      }
    } finally { dropping.current = false; }
  };
  const dropHovering = useFileDrop(fileDropTarget, left && !locked && !templatesOpen && !previewOpen && !settings && !search && !deleteConfirm && section === "files", dropFiles, setPickerError);
  useEffect(() => {
    void session.initialize();
  }, [session]);
  useEffect(() => {
    workspace.synchronize();
  }, [workspace, active?.id, work.busy]);
  useEffect(() => {
    if (boot) {
      sizes.current = {
        ...sizes.current,
        left: boot.config.workspace.leftWidth,
        right: boot.config.workspace.rightWidth,
        table: boot.config.workspace.annotationHeight ?? configDefaults.workspace.annotationHeight,
      };
      if (left) leftPanel.current?.resize(boot.config.workspace.leftWidth);
      if (right) rightPanel.current?.resize(boot.config.workspace.rightWidth);
      if (bottom) bottomPanel.current?.resize(sizes.current.table);
    }
  }, [boot?.config.workspace.leftWidth, boot?.config.workspace.rightWidth, boot?.config.workspace.annotationHeight]);
  const theme = useTheme(boot?.config.workspace.theme ?? "dark");
  // Publish theme CSS before descendant layout effects read colors to paint Canvas.
  useInsertionEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    const pending = installing || !!draft || state.phase === "saving";
    const before = (e: BeforeUnloadEvent) => {
      if (pending) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    let disposed = false;
    let cleanup: (() => void) | undefined;
    if (native)
      void getCurrentWindow()
        .onCloseRequested((e) => {
          if (pending) {
            e.preventDefault();
            setPickerError(installing ? t("正在安装更新，请勿关闭窗口。") : t("请先保存或放弃当前标注编辑，再关闭窗口。"));
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else cleanup = fn;
        })
        .catch((e) => setPickerError(errorText(e)));
    return () => {
      disposed = true;
      cleanup?.();
      window.removeEventListener("beforeunload", before);
    };
  }, [draft, state.phase, installing]);
  const neighbor = navigation?.tabId === tab?.id ? navigation?.neighbor : undefined;
  const previousFile = neighbor?.(active?.id, -1);
  const nextFile = neighbor?.(active?.id, 1);
  useNotice(error?.message, error?.code.startsWith("AnnotationChannel") ? "warning" : "error", "session-error", error);
  useNotice(pickerError, "error", "picker-error");
  useNotice(opened?.audio.source?.warning, "warning", "audio-header-warning", active?.id);
  useNotice(work.error, "error", "workspace-error");
  useNotice(work.warning, "warning", "workspace-warning");
  useNotice(
    state.notice &&
      state.notice !== "打开" &&
      state.notice !== boot?.warnings.join("；")
      ? state.notice
      : "",
    /失败|超过/.test(state.notice)
      ? "warning"
      : state.notice.includes("已保存")
        ? "success"
        : "info",
    "session-notice",
  );
  useNotice(boot?.warnings.join("；"), "warning", "startup-warning");
  if (!boot)
    return (
      <div className="startup">
        <Toaster />
        {!error && <Spinner size={32} />}
        <h1>AudioLabel</h1>
        <p className="feedback-text" data-tone={error ? "error" : undefined}>{error ? t("工作台加载失败") : t("正在加载工作台…")}</p>
        {error && (
          <Button onClick={() => void session.initialize()}>{t("重试")}</Button>
        )}
      </div>
    );
  const changeTheme = () => preferences.change({ theme: theme === "dark" ? "light" : "dark" });
  const toggleSection = (value: typeof section) => {
    if (section === value) setLeft((v) => !v);
    else {
      setSection(value);
      setLeft(true);
    }
  };
  const selectRelative = (delta: -1 | 1) => {
    if (!rows.length) return;
    const ordered = rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => Number(a.row.start_sec) - Number(b.row.start_sec));
    const current = ordered.findIndex(entry => entry.index === selected);
    const last = ordered.length - 1;
    let next = current + delta;
    if (current < 0) next = delta === 1 ? 0 : last;
    else if (next < 0) next = last;
    else if (next > last) next = 0;
    selectAndReveal(ordered[next].index);
  };
  const exportWorkspace = async (scope: "saved" | "all" | "marked") => {
    if (!tab || locked || exportingAnnotations) return;
    const result = await annotationExport.run(workspaceKey(tab), scope, boot.config.annotationExport?.directory, progress => {
      const message = progress.phase === "preparing" ? t(scope === "marked" ? "正在准备导出文件…" : "正在准备导出标注…")
        : progress.phase === "finalizing" || progress.completed === progress.total ? t("正在完成导出…")
        : t(scope === "marked" ? "正在导出：{0}/{1} 个文件（{2}%）" : "正在导出标注：{0}/{1} 个文件（{2}%）", [progress.completed, progress.total, Math.floor(progress.completed / progress.total * 100)]);
      notify("loading", message, "annotation-export");
    });
    if (result.kind === "exported") notify("success", t(scope === "marked" ? "已导出 {0} 个文件到 {1}" : "已导出 {0} 份标注文件到 {1}", [result.value.files, result.value.path]), "annotation-export");
    else if (result.kind === "error") notify("error", result.error, "annotation-export");
  };
  const menus: AppMenu = [
    {
      label: t("文件"),
      items: [
        {
          id: "newWindow",
          label: t("新建窗口"),
          action: () => {
            if (native)
              void invoke("new_window").catch((e) =>
                setPickerError(errorText(e)),
              );
            else window.open(window.location.href, "_blank", "noopener");
          },
        },
        {
          separatorBefore: true,
          id: "openDirectory",
          label: t("打开目录…"),
          action: () => void openSource(true),
          disabled: locked,
        },
        {
          id: "openFile",
          label: native ? t("打开 WAV 文件…") : t("加载演示工作区"),
          action: () => void openSource(false),
          disabled: locked,
        },
        {
          label: t("打开最近访问"),
          wideSubmenu: boot.platform === "windows",
          action: () => {},
          disabled: locked,
          children: [
            ...(recentMenuSources.length
              ? recentMenuSources.map((source, index) => ({
                  separatorBefore: index > 0 && index === recentGroups.directories.length,
                  label: `${t(source.kind === "directory" ? "目录" : "文件")} · ${displayPath(source.path)}`,
                  action: () => {
                    void openRecent(source);
                  },
                }))
              : [
                  {
                    label: t("暂无最近访问记录"),
                    disabled: true,
                    action: () => {},
                  },
                ]),
            {
              separatorBefore: true,
              label: t("清空最近访问"),
              disabled: !recent.length,
              action: () => {
                void clearRecent();
              },
            },
          ],
        },
        {
          separatorBefore: true,
          id: "search",
          label: t("搜索文件与命令…"),
          action: () => setSearch(true),
          disabled: !!draft,
        },
        { id: "templates", label: t("标注模板…"), action: () => setTemplatesOpen(true), disabled: locked },
        { id: "previewLabels", label: t("预览标注文件"), action: () => setPreviewOpen(true), disabled: locked || !active || !opened },
        {
          label: t(exportingAnnotations ? "正在导出…" : "导出"), action: () => {},
          disabled: !native || locked || !tab?.files.length || exportingAnnotations,
          children: [
            { id: "exportSavedAnnotations", label: t("新增或编辑过的标注文件"), action: () => void exportWorkspace("saved") },
            { id: "exportMarkedFiles", label: t("已标记的音频及标注文件"), action: () => void exportWorkspace("marked") },
            { id: "exportAllAnnotations", label: t("所有标注文件"), action: () => void exportWorkspace("all") },
          ],
        },
        {
          separatorBefore: true,
          id: "settings",
          label: t("设置…"),
          action: () => setSettings(true),
          disabled: locked,
        },
        {
          id: "back",
          separatorBefore: true,
          label: t("后退"),
          action: () => void workspace.visit(-1),
          disabled: locked || !tab || tab.cursor <= 0,
        },
        {
          id: "forwardVisit",
          label: t("前进"),
          action: () => void workspace.visit(1),
          disabled: locked || !tab || tab.cursor >= tab.visits.length - 1,
        },
        {
          separatorBefore: true,
          id: "closeWorkspace",
          label: t("关闭当前工作区"),
          action: () => tab && void workspace.closeTab(tab.id),
          disabled: locked || !tab,
        },
        {
          id: "closeEditor",
          label: t("关闭音频视图"),
          action: () => void workspace.closeEditor(),
          disabled: locked || !active,
        },
        {
          id: "closeWindow",
          label: t("关闭窗口"),
          disabled: !native || locked,
          action: () => {
            void getCurrentWindow()
              .close()
              .catch((e) => setPickerError(errorText(e)));
          },
        },
      ],
    },
    {
      label: t("编辑"),
      items: [
        {
          id: "undo",
          label: t("撤销标注操作"),
          action: () => void session.undo(),
          disabled: locked || !state.canUndo,
        },
        {
          id: "redo",
          label: t("重做标注操作"),
          action: () => void session.redo(),
          disabled: locked || !state.canRedo,
        },
        {
          separatorBefore: true,
          id: "annotate",
          label: t("新增标注…"),
          action: add,
          disabled: !canAddAnnotation,
        },
        {
          id: "edit",
          label: t("编辑选中标注…"),
          action: () => selected !== null && edit(selected),
          disabled: !canAnnotate || selected === null,
        },
        {
          id: "duplicate",
          label: t("复制选中标注"),
          action: () => void session.duplicateSelected(),
          disabled: !canAnnotate || selected === null,
        },
        {
          id: "split",
          label: t("在播放头拆分标注"),
          action: () =>
            void session.splitSelected(timeline.current?.getPosition() ?? NaN),
          disabled: !canAnnotate || selected === null,
        },
        {
          id: "delete",
          label: t("删除选中标注…"),
          action: () => setDeleteConfirm(true),
          disabled: !canAnnotate || selected === null,
        },
        {
          separatorBefore: true,
          id: "selectAll",
          label: t("全选时间范围"),
          action: () => selectTime([0, opened?.audio.duration ?? 0]),
          disabled: !ready,
        },
        {
          id: "clearSelection",
          label: t("清除时间选区"),
          action: () => {
            if (timeline.current?.cancelDivider()) return;
            const p = timeline.current?.getPosition() ?? 0;
            selectTime([p, p]);
          },
          disabled: !ready,
        },
      ],
    },
    {
      label: t("视图"),
      items: [
        {
          id: "waveform",
          label: t("波形"),
          checked: mode === "waveform",
          action: () => setMode("waveform"),
        },
        {
          id: "spectrum",
          label: t("频谱"),
          checked: mode === "spectrum",
          action: () => setMode("spectrum"),
        },
        {
          id: "both",
          label: t("多视图"),
          checked: mode === "both",
          action: () => setMode("both"),
        },
        {
          separatorBefore: true,
          id: "fit",
          label: t("显示全文件"),
          action: () => timeline.current?.fit(),
          disabled: !active,
        },
        {
          id: "zoomSelection",
          label: t("缩放到选区"),
          action: () => timeline.current?.zoomSelection(),
          disabled: !active || selection[1] <= selection[0],
        },
        {
          id: "focusView",
          label: t("聚焦显示"),
          action: () => timeline.current?.focusView(),
          disabled: !opened || timelineLocked,
        },
        {
          id: "timeSettings",
          label: t("时间格式与刻度…"),
          action: () => timeline.current?.openTimeSettings(),
          disabled: !active,
        },
        {
          separatorBefore: true,
          id: "markers",
          label: t("显示标注"),
          checked: markers,
          action: () => preferences.change({ markers: !markers }),
        },
        {
          id: "snap",
          label: t("吸附标注边界"),
          checked: snap,
          action: () => preferences.change({ snap: !snap }),
        },
        {
          separatorBefore: true,
          id: "theme",
          label: t("切换深浅主题"),
          action: changeTheme,
        },
      ],
    },
    {
      label: t("播放"),
      items: [
        {
          id: "play",
          label: t("播放 / 停止"),
          action: () => {
            if (fileShortcutTarget && timelineLocked) requestedPlayback.current = true;
            else timeline.current?.play();
          },
          disabled: (!opened || timelineLocked) && !fileShortcutTarget,
        },
        {
          id: "stop",
          label: t("停止"),
          action: () => timeline.current?.stop(),
          disabled: !active,
        },
        {
          id: "loop",
          label: t("循环试听"),
          action: () => timeline.current?.toggleLoop(),
          disabled: !active,
        },
        {
          separatorBefore: true,
          id: "mute",
          label: t("静音"),
          action: () => monitoring.current?.toggleMute(),
          disabled: !active,
        },
        {
          id: "speed",
          label: t("播放速度…"),
          action: () => monitoring.current?.openSpeed(),
          disabled: !active,
        },
        {
          separatorBefore: true,
          id: "previousAnnotation",
          label: t("上一个标注"),
          action: () => selectRelative(-1),
          disabled: !ready || !rows.length,
        },
        {
          id: "nextAnnotation",
          label: t("下一个标注"),
          action: () => selectRelative(1),
          disabled: !ready || !rows.length,
        },
        {
          separatorBefore: true,
          id: "previous",
          label: t("上一个文件"),
          action: () => navigateFile(previousFile?.id),
          disabled: locked || !previousFile,
        },
        {
          id: "next",
          label: t("下一个文件"),
          action: () => navigateFile(nextFile?.id),
          disabled: locked || !nextFile,
        },
      ],
    },
    {
      label: t("窗口"),
      items: [
        { id: "newStatistics", label: t("新建标注统计"), action: openStatistics, disabled: locked },
        { id: "newChecks", label: t("新建标注检查"), action: openChecks, disabled: locked },
        { id: "newPomodoro", label: t("新建认真工作番茄钟"), action: openPomodoro, disabled: locked },
        {
          id: "left",
          label: t("左侧栏"),
          checked: left,
          action: () => setLeft((v) => !v),
        },
        {
          id: "bottom",
          label: t("标注信息表格"),
          checked: bottom,
          action: () => setBottom((v) => !v),
        },
        {
          id: "right",
          label: t("扩展侧栏"),
          checked: right,
          action: () => setRight((v) => !v),
        },
        {
          separatorBefore: true,
          id: "focus",
          label: t("专注画布"),
          action: () => {
            setLeft(false);
            setRight(false);
            setBottom(false);
          },
        },
        {
          id: "layout",
          label: t("恢复默认布局"),
          action: restoreLayout,
        },
      ],
    },
  ];
  menus
    .find((m) => m.label === t("视图"))!
    .items.push(
      { id: "addDivider", label: t("新增分隔线"), action: () => timeline.current?.addDivider(), disabled: !ready },
      { id: "clearDividers", label: t("删除所有分隔线"), action: () => timeline.current?.clearDividers(), disabled: !ready },
      {
        id: "zoomIn",
        separatorBefore: true,
        label: t("放大时间轴"),
        action: () => timeline.current?.zoom(0.5),
        disabled: !ready,
      },
      {
        id: "zoomOut",
        label: t("缩小时间轴"),
        action: () => timeline.current?.zoom(2),
        disabled: !ready,
      },
      {
        id: "amplitudeUp",
        label: t("放大波形幅度"),
        action: () => timeline.current?.zoomAmplitude(2),
        disabled: !ready || !hasWaveform,
      },
      {
        id: "amplitudeDown",
        label: t("缩小波形幅度"),
        action: () => timeline.current?.zoomAmplitude(0.5),
        disabled: !ready || !hasWaveform,
      },
    );
  menus
    .find((m) => m.label === t("播放"))!
    .items.push(
      { id: "auditionStart", label: t("试听选区起点"), action: () => timeline.current?.audition("start"), disabled: !opened || timelineLocked || selection[1] <= selection[0] },
      { id: "auditionEnd", label: t("试听选区终点"), action: () => timeline.current?.audition("end"), disabled: !opened || timelineLocked || selection[1] <= selection[0] },
      {
        id: "pause",
        separatorBefore: true,
        label: t("暂停试听"),
        action: () => timeline.current?.pause(),
        disabled: !opened || timelineLocked,
      },
      {
        id: "start",
        label: t("回到文件起点"),
        action: () => timeline.current?.seek(0),
        disabled: !opened || timelineLocked,
      },
      {
        id: "end",
        label: t("跳到文件末尾"),
        action: () => timeline.current?.seek(opened?.audio.duration ?? 0),
        disabled: !opened || timelineLocked,
      },
      {
        id: "rewind",
        label: t("快退（视窗十分之一）"),
        action: () => timeline.current?.seekRelative(-1),
        disabled: !opened || timelineLocked,
      },
      {
        id: "forward",
        label: t("快进（视窗十分之一）"),
        action: () => timeline.current?.seekRelative(1),
        disabled: !opened || timelineLocked,
      },
      {
        id: "selectionStart",
        separatorBefore: true,
        label: t("跳到选区起点"),
        action: () => timeline.current?.seek(selection[0]),
        disabled: !opened || timelineLocked,
      },
      {
        id: "selectionEnd",
        label: t("跳到选区终点"),
        action: () => timeline.current?.seek(selection[1]),
        disabled: !opened || timelineLocked,
      },
    );
  menus
    .find((m) => m.label === t("视图"))!
    .items.push(
      {
        id: "selectTool",
        separatorBefore: true,
        label: t("选择工具"),
        checked: tool === "select",
        action: () => { timeline.current?.cancelDivider(); setTool("select"); },
        disabled: !opened || timelineLocked,
      },
      {
        id: "panTool",
        label: t("平移工具"),
        checked: tool === "pan",
        action: () => { timeline.current?.cancelDivider(); setTool("pan"); },
        disabled: !opened || timelineLocked,
      },
      { id: "centerPlayhead", label: t("居中播放头"), action: () => timeline.current?.centerPlayhead(), disabled: !opened || timelineLocked },
      { id: "snapReferences", label: t("选区吸附到分隔线"), checked: snapReferences, action: () => setSnapReferences(v => !v), disabled: !opened || timelineLocked },
      { id: "toggleAllChannels", label: t("切换全部通道选择"), action: () => timeline.current?.toggleAllChannels(), disabled: !opened || opened.audio.channels < 2 || timelineLocked },
      { id: "resetCanvas", label: t("重置画布布局"), action: () => timeline.current?.resetCanvas(), disabled: !opened || timelineLocked },
      { id: "analysisTools", label: t("分析工具"), action: () => setAnalysisVersion(state.audioVersion), disabled: !opened || timelineLocked },
      {
        id: "drawingSettings",
        label: t("绘制设置"),
        action: () => setDrawingSettingsOpen(true),
        disabled: !opened || timelineLocked,
      },
    );
  const adjustMix = (
    patch: (
      value: ReturnType<typeof listening.getSnapshot>["value"],
    ) => Partial<ReturnType<typeof listening.getSnapshot>["value"]>,
  ) => listening.update(patch(listening.getSnapshot().value));
  menus
    .find((m) => m.label === t("播放"))!
    .items.push(
      {
        id: "audioSettings",
        separatorBefore: true,
        label: t("音频设置"),
        action: () => monitoring.current?.openAudio(),
        disabled: !ready,
      },
      {
        id: "rescanDevices",
        label: t("重新扫描音频设备"),
        action: () => monitoring.current?.rescanDevices(),
        disabled: !ready || !native,
      },
      { id: "auditionSettings", label: t("边界精听设置"), action: () => timeline.current?.openAuditionSettings(), disabled: !opened || timelineLocked },
      { id: "gainSettings", label: t("输出增益设置"), action: () => monitoring.current?.openGain(), disabled: !opened || timelineLocked },
      {
        id: "gainUp",
        label: t("提高输出增益"),
        action: () =>
          adjustMix((v) => ({ fullScale: false, gainDb: Math.min(maxGainDb, v.gainDb + 1) })),
        disabled: !ready,
      },
      {
        id: "gainDown",
        label: t("降低输出增益"),
        action: () =>
          adjustMix((v) => ({ fullScale: false, gainDb: Math.max(-36, v.gainDb - 1) })),
        disabled: !ready,
      },
      {
        id: "panLeft",
        label: t("声像向左"),
        action: () =>
          adjustMix((v) => ({ pan: Math.max(-1, +(v.pan - 0.1).toFixed(1)) })),
        disabled: !ready,
      },
      {
        id: "panRight",
        label: t("声像向右"),
        action: () =>
          adjustMix((v) => ({ pan: Math.min(1, +(v.pan + 0.1).toFixed(1)) })),
        disabled: !ready,
      },
      {
        id: "resetMix",
        label: t("重置输出增益和声像"),
        action: () => listening.update({ gainDb: 0, pan: 0, fullScale: false }),
        disabled: !ready,
      },
    );
  menus.find((m) => m.label === t("编辑"))!.items.push(
    { id: "quickAnnotations", label: t("快捷标注…"), action: () => setQuickOpen(true), disabled: locked },
    ...(boot.config.quickAnnotations ?? []).map((preset) => ({
      id: `quick:${preset.id}` as const,
      label: `${t("快捷标注")} · ${preset.name}`,
      action: () => session.beginQuickAnnotation(preset),
      disabled: !canAddAnnotation || !!quickAnnotationError(preset, boot.template),
    })),
  );
  const bindings = resolveBindings(boot.config.shortcuts);
  for (const preset of boot.config.quickAnnotations ?? []) bindings[`quick:${preset.id}`] = preset.binding;
  for (const menu of menus) bindMenuShortcuts(menu.items, bindings);
  const modalMenus = blockMenus(menus, !!boot.migrationRecovery || shortcutModal);
  const newItems = [
    {
      id: "openDirectory" as const,
      label: t("打开目录…"),
      icon: <FolderOpen size={16} />,
      action: () => void openSource(true),
    },
    {
      id: "openFile" as const,
      label: native ? t("打开 WAV 文件…") : t("加载演示工作区"),
      icon: <FileAudio2 size={16} />,
      action: () => void openSource(false),
    },
  ];
  return (
    <ShortcutProvider bindings={bindings}>
      <KeyboardActions
        items={menus.flatMap((m) => menuLeaves(m.items)).filter(item => !timelineLocked || item.id === "play")}
        onSelectionArrow={!timelineLocked && editor?.selectionArrowKeys
          ? (edge, direction) => timeline.current?.nudgeBoundary(edge, direction) ?? false
          : undefined}
        blocked={(timelineLocked && !fileShortcutTarget) || shortcutModal}
      />
      <TooltipProvider delayDuration={300}>
        <div className="app-shell">
          <TitleBar
            update={updateBadge && { version: updateBadge.version, open: updates.show }}
            platform={boot.platform ?? "browser"}
            menus={modalMenus}
            theme={theme}
            left={left}
            right={right}
            canBack={!locked && !!tab && tab.cursor > 0}
            canForward={!locked && !!tab && tab.cursor < tab.visits.length - 1}
            onBack={() => void workspace.visit(-1)}
            onForward={() => void workspace.visit(1)}
            onLeft={() => setLeft((v) => !v)}
            onRight={() => setRight((v) => !v)}
            onSearch={() => setSearch(true)}
            onTheme={changeTheme}
            onError={setPickerError}
          />
          <Toaster />
          {(work.sourceProgress || work.summaryProgress || work.operation === "source" ||
            picking ||
            state.configuring ||
            state.phase === "saving" ||
            state.phase === "booting" ||
            (state.phase === "loading" && !state.opening)) && (
            <div className="workspace-busy" role="status">
              {work.sourceProgress ? <WorkspaceImportProgress progress={work.sourceProgress} name={work.sourceName} /> : work.summaryProgress && state.phase === "idle" && !state.configuring && !picking ? <WorkspaceImportProgress progress={work.summaryProgress} name={work.summaryName} /> : <>
              <Spinner />
              <span>
                {state.configuring
                  ? t("正在保存设置…")
                  : state.phase === "saving"
                    ? t("正在保存标注…")
                    : picking
                      ? t("正在选择或导出文件…")
                      : t("正在读取工作区…")}
              </span>
              </>}
            </div>
          )}
          <div className="workspace-layout" data-left={left} data-right={right}>
            <nav className="activity-bar" aria-label={t("工作区导航")}>
              {(
                [
                  { id: "files", name: t("文件夹"), icon: FolderOpen },
                  { id: "history", name: t("操作历史"), icon: History },
                  { id: "remote", name: t("远端任务"), icon: Cloud },
                ] as const
              ).map((item) => (
                <IconButton
                  key={item.id}
                  label={item.name}
                  aria-pressed={section === item.id && left}
                  onClick={() => toggleSection(item.id)}
                >
                  <item.icon size={22} />
                </IconButton>
              ))}
              <div className="activity-spacer" />
              <Dropdown
                label={t("设置菜单")}
                onCloseAutoFocus={(event) => {
                  if (quickOpen) {
                    event.preventDefault();
                    document.querySelector<HTMLElement>(".quick-annotations")?.focus();
                  }
                }}
                icon={<SettingsIcon size={22} />}
                side="right"
                items={[
                  {
                    id: "settings",
                    label: t("设置…"),
                    action: () => setSettings(true),
                    disabled: locked,
                  },
                  {id:"templates",label:t("标注模板…"),action:()=>setTemplatesOpen(true),disabled:locked},
                  {id:"quickAnnotations",label:t("快捷标注…"),action:()=>setQuickOpen(true),disabled:locked},
                  {
                    id: "search",
                    label: t("搜索文件与命令…"),
                    action: () => setSearch(true),
                  },
                  {
                    separatorBefore: true,
                    id: "right",
                    label: right ? t("关闭扩展侧栏") : t("显示扩展侧栏"),
                    action: () => setRight((v) => !v),
                  },
                  {
                    label: t("检查更新"),
                    action: () => void updates.manual(),
                  },
                  {
                    label: t("恢复默认布局"),
                    action: restoreLayout,
                  },
                ]}
              />
            </nav>
            <ResizablePanelGroup orientation="horizontal" id="workspace-panels">
                <CollapsiblePanel
                  open={left}
                  keepMounted
                  id="files"
                  panelRef={leftPanel}
                  defaultSize={sizes.current.left}
                  minSize={180}
                  maxSize="35%"
                  onResize={(size) => { if (size.inPixels > 0) sizes.current.left = size.inPixels; }}
                >
                  <aside className="left-sidebar">
                    <div
                      ref={fileDropTarget}
                      className="sidebar-content file-drop-target"
                      hidden={section !== "files"}
                      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = native ? "copy" : "none"; }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (!native) setPickerError(t("请在桌面应用中拖入 WAV 文件或目录"));
                      }}
                    >
                      {dropHovering && <div className="file-drop-overlay" role="status"><FolderOpen size={32} /><span>{t("松开以打开 WAV 文件或目录")}</span><small>{t("创建新工作区，目录将递归扫描")}</small></div>}
                      <Tabs
                        className="workspace-tab-root"
                        value={work.activeId ?? ""}
                        onValueChange={(id) => void workspace.switchTab(id)}
                      >
                        <SidebarTabStrip
                          label={t("文件工作区")}
                          actions={
                            <Dropdown
                              label={t("打开新工作区")}
                              icon={<Plus size={18} />}
                              items={newItems}
                              disabled={locked}
                            />
                          }
                        >
                          {work.tabs.map((workspaceItem, position) => (
                            <SidebarTab
                              key={workspaceItem.id}
                              id={workspaceItem.id}
                              label={workspaceItem.name}
                              icon={
                                work.reloadingId === workspaceItem.id ? (
                                  <Spinner />
                                ) : (
                                  <FolderOpen size={14} />
                                )
                              }
                              active={workspaceItem.id === work.activeId}
                              position={position}
                              count={work.tabs.length}
                              disabled={locked}
                              closeLabel={t("关闭工作区 {0}", [
                                workspaceItem.name,
                              ])}
                              onClose={(scope) =>
                                void workspace.closeTab(workspaceItem.id, scope)
                              }
                              onReload={() =>
                                void workspace.reloadTab(workspaceItem.id)
                              }
                            />
                          ))}
                        </SidebarTabStrip>
                        {tab && filePanelActions ? (
                          <TabsContent
                            className="workspace-tab-content"
                            value={tab.id}
                          >
                            <FilePanel key={tab.id}
                              onFileOrder={receiveFileOrder}
                              firstAvailableAudio={client.firstAvailableAudio}
                              latestAnnotated={client.latestAnnotated}
                              tab={tab}
                              matchedFiles={matchedFiles}
                              onClearMatch={clearStatisticsMatch}
                              activeId={active?.id}
                              statuses={statuses}
                              counts={state.counts}
                              statusIcons={boot.config.fileStatusIcons}
                              iconSize={boot.config.fileStatusIconSize}
                              contextRows={boot.config.workspace.fileListContextRows ?? configDefaults.workspace.fileListContextRows}
                              durations={state.durations}
                              disabled={locked}
                              {...filePanelActions}
                              listApplications={native ? listFileApplications : undefined}
                              readAnnotationDeletion={client.planAnnotationDeletion}
                            />
                          </TabsContent>
                        ) : (
                          <div className="empty-state">
                            <FolderOpen size={28} />
                            <p>{t("打开或拖入 WAV 文件、目录")}</p>
                            <Button
                              variant="outline"
                              onClick={() => void openSource(true)}
                            >
                              {t("打开目录")}
                            </Button>
                          </div>
                        )}
                      </Tabs>
                    </div>
                    {section === "history" && (
                      <AnnotationHistory files={tab?.files} currentFile={active} activity={state.activity} undo={state.history} locked={locked || !!draft} onNavigate={item => workspace.openRecentFile(item.path, item.fileName)} />
                    )}
                    {section === "remote" && (
                      <Panel title={t("远端任务")}>
                        <div className="empty-state">
                          <Cloud size={30} />
                          <p>{t("敬请期待")}</p>
                        </div>
                      </Panel>
                    )}
                  </aside>
                </CollapsiblePanel>
              {left && <ResizableHandle aria-label={t("调整左侧栏宽度")} />}
              <ResizablePanel id="editor" minSize={300}>
                <main className="editor-column" aria-busy={!!state.opening}>
                  {state.opening?.slow && work.operation !== "source" && (
                    <div className="editor-loading" role="status">
                      <Spinner />
                      <span>{t("正在打开音频…")}</span>
                    </div>
                  )}
                  {active && opened ? (
                    <>
                      <header className={`editor-heading${opened.audio.channels > 1 ? " has-channel-controls" : ""}`}>
                        <FileAudio2 size={17} />
                        <HoverCard
                          content={
                            <>
                              <strong>{numberedFileName(active.name, active.ordinal)}</strong>
                              <dl>
                                <dt>{t("格式")}</dt>
                                <dd>
                                  {opened.audio.source?.format ?? t("演示数据")}
                                </dd>
                                <dt>{t("大小")}</dt>
                                <dd>
                                  {opened.audio.source
                                    ? `${(opened.audio.source.sizeBytes / 1024 / 1024).toFixed(2)} MiB (${opened.audio.source.sizeBytes.toLocaleString()} B)`
                                    : "—"}
                                </dd>
                                <dt>{t("时长")}</dt>
                                <dd>{opened.audio.duration.toFixed(3)} s</dd>
                                <dt>{t("采样率")}</dt>
                                <dd>{opened.audio.sampleRate} Hz</dd>
                                <dt>{t("位深")}</dt>
                                <dd>
                                  {opened.audio.source
                                    ? `${opened.audio.source.bitsPerSample} bit`
                                    : "—"}
                                </dd>
                                <dt>{t("通道数")}</dt>
                                <dd>{opened.audio.channels}</dd>
                                <dt>{t("采样帧数")}</dt>
                                <dd>{opened.audio.frameCount}</dd>
                                {opened.audio.source && <><dt>{t("读取方式")}</dt><dd>{opened.audio.source.streamed ? t("分块读取") : t("内存缓存")}</dd></>}
                                <dt>{t("路径")}</dt>
                                <dd>{active.path}</dd>
                              </dl>
                            </>
                          }
                        >
                          <h1 tabIndex={0}>{numberedFileName(active.name, active.ordinal)}</h1>
                        </HoverCard>
                        {opened.audio.channels > 1 && <div className="channel-controls-host" ref={setChannelControlsHost} />}
                        <IconButton
                          shortcutId="bottom"
                          label={
                            bottom
                              ? t("收起标注信息表格")
                              : t("展开标注信息表格")
                          }
                          onClick={() => setBottom((v) => !v)}
                        >
                          {bottom ? (
                            <PanelBottomClose size={17} />
                          ) : (
                            <PanelBottomOpen size={17} />
                          )}
                        </IconButton>
                        <IconButton
                          shortcutId="closeEditor"
                          label={t("关闭中央区域")}
                          disabled={locked}
                          onClick={() => void workspace.closeEditor()}
                        >
                          <X size={17} />
                        </IconButton>
                      </header>
                      <div className="editor-toolbar-scroll">
                        <div
                          className="editor-toolbar"
                          role="toolbar"
                          aria-label={t("音频编辑工具")}
                        >
                          <DrawingViewSelect compact value={mode} onChange={setMode} />
                          <span className="toolbar-separator" />
                          {[
                            {
                              id: "selectTool" as const,
                              name: t("选择工具"),
                              icon: MousePointer2,
                              pressed: tool === "select",
                              action: () => { timeline.current?.cancelDivider(); setTool("select"); },
                            },
                            {
                              id: "panTool" as const,
                              name: t("平移工具"),
                              icon: Hand,
                              pressed: tool === "pan",
                              action: () => { timeline.current?.cancelDivider(); setTool("pan"); },
                            },
                            {
                              id: "snap" as const,
                              name: t("吸附工具"),
                              icon: Magnet,
                              pressed: snap,
                              action: () => preferences.change({ snap: !snap }),
                            },
                            {
                              id: "markers" as const,
                              name: t("显示标注"),
                              icon: Tag,
                              pressed: markers,
                              action: () => preferences.change({ markers: !markers }),
                            },
                          ].map((i) => (
                            <IconButton
                              key={i.name}
                              shortcutId={i.id}
                              label={i.name}
                              aria-pressed={i.pressed}
                              onClick={i.action}
                            >
                              <i.icon size={17} />
                            </IconButton>
                          ))}
                          <Dropdown label={t("分隔线工具")} icon={<BetweenVerticalStart size={17} />} disabled={!ready}
                            items={[
                              { id: "addDivider", label: t("新增分隔线"), action: () => timeline.current?.addDivider() },
                              { id: "clearDividers", label: t("删除所有分隔线"), action: () => timeline.current?.clearDividers() },
                              { id: "snapReferences", label: t("选区吸附到分隔线"), separatorBefore: true, checked: snapReferences, action: () => setSnapReferences(value => !value) },
                            ]} />
                          <RmsControl key={state.audioVersion} open={analysisVersion === state.audioVersion}
                            onOpenChange={open => setAnalysisVersion(open ? state.audioVersion : undefined)} generation={timelineLocked ? undefined : opened.fileLevel?.generation}
                            selection={selection} channels={state.selectionChannels} channelCount={opened.audio.channels} />
                          <span className="toolbar-separator" />
                          <IconButton
                            shortcutId="undo"
                            label={t("撤销")}
                            disabled={locked || !state.canUndo}
                            onClick={() => void session.undo()}
                          >
                            <Undo2 size={17} />
                          </IconButton>
                          <IconButton
                            shortcutId="redo"
                            label={t("重做")}
                            disabled={locked || !state.canRedo}
                            onClick={() => void session.redo()}
                          >
                            <Redo2 size={17} />
                          </IconButton>
                          <span className="toolbar-separator" />
                          <MonitoringControls
                            fileLevel={opened.fileLevel}
                            selection={selection}
                            ref={monitoring}
                            session={listening}
                          />
                          <DisplaySettings
                            open={drawingSettingsOpen}
                            onOpenChange={setDrawingSettingsOpen}
                            value={display}
                            onChange={display => preferences.change({ display })}
                            sampleRate={opened.audio.sampleRate}
                          />
                        </div>
                      </div>
                      <ResizablePanelGroup
                        orientation="vertical"
                        id="editor-panels"
                      >
                        <ResizablePanel id="audio" minSize={160}>
                          <Timeline
                            openingSpectrum={openingSpectrum}
                            key={`${tab?.id}/${active.id}/${state.audioVersion}`}
                            ref={timeline}
                            onWaveformVisibilityChange={setHasWaveform}
                            fileId={active.id}
                            channelControlsHost={channelControlsHost}
                            onChannelsChange={selectChannels}
                            committedChannels={state.selectionChannels}
                            annotationChannel={boot.config.annotation?.selectionChannel ?? 1}
                            listening={listening}
                            referenceSettings={editorDefaults(boot.config).references}
                            template={boot.template}
                            templateBound={boot.templateBound}
                            audio={opened.audio}
                            rows={rows}
                            selection={selection}
                            selected={selected}
                            mode={mode}
                            display={display}
                            timeDisplay={timeDisplay}
                            onTimeDisplay={time => preferences.change({ time })}
                            playbackPreferences={playbackPreferences}
                            viewportPreferences={editorDefaults(boot.config).viewport}
                            suspendPlayback={
                              state.phase === "loading" || work.busy || !!work.reloadingId || picking ||
                              settings || search || deleteConfirm ||
                              (!!draft && draft.mode !== "timing" && (draft.index !== null || playbackPreferences.pauseOnAnnotationDialog))
                            }
                            theme={theme}
                            tool={tool}
                            snap={snap}
                            snapReferences={snapReferences}
                            markers={markers}
                            markerIcon={boot.config.markerIcon}
                            markerStyle={boot.config.editor?.markerStyle}
                            annotationCountFormat={boot.config.editor?.annotationCountFormat}
                            hideSelectionPlayhead={boot.config.editor?.hideSelectionPlayhead}
                            boundaryStepMs={boot.config.editor?.boundaryStepMs}
                            annotationCountMode={boot.config.editor?.annotationCountMode}
                            showOffscreenAnnotations={boot.config.editor?.showOffscreenAnnotations ?? true}
                            rulerSelection={boot.config.editor?.rulerSelection ?? true}
                            initialView={
                              tab?.activeId === active.id ? tab.view : undefined
                            }
                            onViewChange={onView}
                            timingEditing={draft?.mode === "timing"}
                            timingActions={draft?.mode === "timing" ? range => <AnnotationTimingBar session={session} draft={draft} range={range} busy={state.phase !== "idle"} error={error} /> : undefined}
                            onTimingChange={editTiming}
                            onCancelTiming={() => session.cancelDraft()}
                            onSelection={selectTime}
                            onSelect={selectClickedAnnotation}
                            onEdit={edit}
                            onDelete={(i) => {
                              session.select(i);
                              setDeleteConfirm(true);
                            }}
                            disabled={
                              timelineLocked || settings || search || deleteConfirm
                            }
                          />
                        </ResizablePanel>
                        {bottom && (
                          <ResizableHandle aria-label={t("调整标注表高度")} />
                        )}
                          <CollapsiblePanel
                            open={bottom}
                            id="annotations"
                            panelRef={bottomPanel}
                            defaultSize={sizes.current.table}
                            minSize={rows.length > 100 ? 144 : 100}
                            maxSize="45%"
                            onResize={(size) => { if (size.inPixels > 0) sizes.current.table = size.inPixels; }}
                          >
                            <div className="annotation-dock">
                              <AnnotationTable
                                navigationVersion={annotationNavigation}
                                onChooseTemplate={boot.templateBound === false ? () => setTemplatesOpen(true) : undefined}
                                fileId={active?.id}
                                onPreview={() => setPreviewOpen(true)}
                                statisticsConditions={
                                  statisticsMatch?.workspaceId === tab?.id &&
                                  matchedFiles?.has(active?.id ?? "")
                                    ? statisticsMatch?.conditions
                                    : undefined
                                }
                                timeDisplay={timeDisplay}
                                rows={rows}
                                template={boot.template}
                                selected={selected}
                                disabled={!canAnnotate}
                                canAdd={canAddAnnotation}
                                onSelect={selectClickedAnnotation}
                                onEdit={edit}
                                onAdd={add}
                                onDelete={() => setDeleteConfirm(true)}
                                  onClose={() => setBottom(false)}
                              />
                            </div>
                          </CollapsiblePanel>
                      </ResizablePanelGroup>
                    </>
                  ) : (
                    <div className="editor-empty">
                      <AudioLines size={40} />
                      <h1>
                        {t("选择音频，开始标注")}
                      </h1>
                      <p>{t("打开工作区，在文件列表选择 WAV 音频")}</p>
                      <div>
                        <Button
                          disabled={locked}
                          onClick={() => void openSource(true)}
                        >
                          <FolderOpen size={16} />
                          {t("打开目录")}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={locked}
                          onClick={() => void openSource(false)}
                        >
                          <Plus size={16} />
                          {native ? t("打开文件") : t("加载演示工作区")}
                        </Button>
                      </div>
                      <small>
                        {native
                          ? t("原始音频只读 · 标注保存到同名 TSV")
                          : t("浏览器演示 · 无真实文件写入与音频输出")}
                      </small>
                    </div>
                  )}
                </main>
              </ResizablePanel>
              {right && <ResizableHandle aria-label={t("调整右侧栏宽度")} />}
              <CollapsiblePanel
                open={right}
                keepMounted
                id="extensions"
                panelRef={rightPanel}
                defaultSize={sizes.current.right}
                minSize={180}
                maxSize="30%"
                onResize={(size) => {
                  if (size.inPixels > 0) sizes.current.right = size.inPixels;
                }}
              >
                <aside className="right-sidebar">
                  <Tabs
                    className="statistics-tabs"
                    value={statisticsPages.activeId ?? ""}
                    onValueChange={statisticsTabs.activate}
                  >
                    <div className="sidebar-heading">
                      <SidebarTabStrip
                        label={t("右侧标签页")}
                        actions={
                          <Dropdown
                            label={t("添加右侧标签页")}
                            icon={<Plus size={18} />}
                            items={[
                              {
                                label: t("标注统计"),
                                icon: <BarChart3 size={15} />,
                                action: openStatistics,
                                id: "newStatistics",
                                disabled: locked,
                              },
                              {
                                label: t("标注检查"), icon: <SearchCheck size={15} />, action: openChecks, id: "newChecks", disabled: locked,
                              },
                              {
                                label: t("认真工作番茄钟"),
                                icon: <span aria-hidden="true">🍅</span>,
                                action: openPomodoro,
                                id: "newPomodoro",
                                disabled: locked,
                              },
                            ]}
                          />
                        }
                      >
                        {statisticsPages.tabs.map((page, position) => (
                          <SidebarTab
                            key={page.id}
                            id={page.id}
                            label={page.kind === "checks" ? t("标注检查 {0}", [page.ordinal]) : page.kind === "pomodoro" ? t("番茄钟 {0}", [page.ordinal]) : t("标注统计 {0}", [page.ordinal])}
                            icon={page.kind === "checks" ? <SearchCheck size={14} /> : page.kind === "pomodoro" ? <span aria-hidden="true">🍅</span> : <BarChart3 size={14} />}
                            active={page.id === statisticsPages.activeId}
                            position={position}
                            count={statisticsPages.tabs.length}
                            closeLabel={page.kind === "checks" ? t("关闭标注检查 {0}", [page.ordinal]) : page.kind === "pomodoro" ? t("关闭番茄钟页面") : t("关闭标注统计 {0}", [page.ordinal])}
                            onClose={(scope) =>
                              closeRightPages(page.id, scope)
                            }
                            onReload={() => statisticsTabs.reload(page.id)}
                            reloadDisabled={page.kind === "pomodoro" || !tab}
                          />
                        ))}
                      </SidebarTabStrip>
                    </div>
                    {statisticsPages.tabs.map((page) => (
                      <TabsContent
                        key={page.id}
                        className="statistics-tab-content"
                        value={page.id}
                        forceMount
                      >
                        <Suspense fallback={<Spinner />}>
                          {page.kind === "checks" ? <ChecksPane
                            key={`${tab?.id}/${templateKey(boot.template)}/${JSON.stringify(boot.config.annotation)}`}
                            client={client} repair={(fileId, reference, plan) => session.repairFormat(fileId, reference, plan)}
                            repairBatch={(entries, reference, control) => session.repairFormats(entries, reference, control)}
                            files={tab?.files ?? []} activeId={active?.id} template={boot.template}
                            documentVersion={state.documentVersion} enabled={right && page.id === statisticsPages.activeId}
                            reloadVersion={page.reloadVersion} dirty={!!draft} onLocate={locateCheck}
                            maxIssues={boot.config.annotationChecks?.maxIssues} performance={boot.config.performance} capabilities={boot.ioCapabilities}
                          /> : page.kind === "pomodoro" ? <PomodoroPane session={pomodoro.get(page.id)!} workspace={tab} ordinal={page.ordinal} closing={closingRightPages} /> : <StatisticsPane
                            key={`${tab?.id}/${templateKey(boot.template)}`}
                            enabled={
                              right && page.id === statisticsPages.activeId
                            }
                            reloadVersion={page.reloadVersion}
                            tab={tab}
                            template={boot.template}
                            activeId={active?.id}
                            maxGroupFields={
                              boot.config.statistics?.maxGroupFields ?? 4
                            }
                            maxFiles={boot.config.statistics?.maxFiles ?? 50000}
                            version={state.documentVersion}
                            dirty={!!draft?.changed} paused={state.phase === "saving" || !!boot.migrationRecovery}
                            pageId={page.id}
                            linkedMatch={statisticsMatch?.pageId === page.id ? statisticsMatch : undefined}
                            onSyncMatch={syncStatisticsMatch}
                            onMatch={applyStatisticsMatch}
                          />}
                        </Suspense>
                      </TabsContent>
                    ))}
                    {!statisticsPages.tabs.length && (
                      <div className="empty-state">
                        <BarChart3 size={28} />
                        <p>{t("点击＋添加扩展页")}</p>
                      </div>
                    )}
                  </Tabs>
                </aside>
              </CollapsiblePanel>
            </ResizablePanelGroup>
          </div>
          <StatusBar
            name={active?.name}
            count={rows.length}
            selection={selection}
            onSelection={selectTime}
            disabled={!ready}
            action={state.lastAction}
            phase={
              work.busy || picking || state.configuring
                ? "loading"
                : state.phase
            }
            dirty={!!draft?.changed}
            timeDisplay={timeDisplay}
          />
          {search && (
            <Suspense
              fallback={
                <div className="workspace-busy" role="status">
                  <Spinner />
                  {t("正在加载搜索…")}
                </div>
              }
            >
              <SearchDialog
                open
                onClose={() => setSearch(false)}
                tabs={work.tabs}
                menus={menus}
                onFile={(t, f) => void workspace.openFile(t, f)}
              />
            </Suspense>
          )}
          {draft && draft.mode !== "timing" && (
            <AnnotationDialog
              session={session}
              draft={draft}
              template={boot.template}
              fileName={active?.name ?? ""}
              duration={opened?.audio.duration ?? 0}
              busy={state.phase === "saving"}
            />
          )}
          <AlertDialog
            open={closePomodoroIds.length > 0}
            onClose={() => { if (!closingRightPages) setClosePomodoroIds([]); }}
            title={t("结束并关闭番茄钟？")}
            description={t("所选标签包含尚未结束的番茄钟。关闭会结束计时并保存记录，关闭后无法恢复。")}
            footer={<>
              <AlertDialogCancel asChild>
                <Button variant="outline" disabled={closingRightPages}>{t("取消")}</Button>
              </AlertDialogCancel>
              <Button variant="destructive" disabled={closingRightPages} onClick={() => void finishClosingRightPages(closePomodoroIds)}>
                {t(closingRightPages ? "正在保存…" : "结束并关闭")}
              </Button>
            </>}
          />
          <AlertDialog
            open={deleteConfirm}
            onClose={() => setDeleteConfirm(false)}
            title={t("删除选中标注？")}
            description={t("保存到同名 TSV，可在当前文件会话内撤销。")}
            footer={
              <>
                <AlertDialogCancel asChild>
                  <Button variant="outline">{t("取消")}</Button>
                </AlertDialogCancel>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setDeleteConfirm(false);
                    void session.removeSelected();
                  }}
                >
                  {t("删除并保存")}
                </Button>
              </>
            }
          />
          <AppearanceRoot config={boot.config} theme={theme} />
          {previewOpen && active && <AnnotationFilePreview key={active.id} fileId={active.id} onClose={() => setPreviewOpen(false)} />}
          {boot.migrationRecovery && !templatesOpen && <MigrationRecoveryDialog source={boot.template} error={boot.migrationRecovery} onRecover={()=>session.recoverTemplateMigration()} status={()=>client.templateMigrationStatus?.() ?? Promise.resolve(null)}/>}
          {templatesOpen && <TemplateManager templateBound={boot.templateBound} format={boot.config.annotation?.format ?? "txt"} active={boot.template} client={client} workspace={tab?.name} fileName={active?.name} onApply={ref=>workspace.applyTemplate(ref)} migration={{plan: request=>workspace.planTemplateMigration(request),apply: id=>workspace.applyTemplateMigration(id),status: ()=>client.templateMigrationStatus?.() ?? Promise.resolve(null),recover: ()=>session.recoverTemplateMigration(),refresh:()=>workspace.refreshTemplateWorkspace()}} onClose={()=>setTemplatesOpen(false)}/>}
          {quickOpen && <QuickAnnotations
            config={boot.config} template={boot.template} templateBound={!!tab && boot.templateBound !== false} canUse={!!canAddAnnotation}
            onSave={(value) => workspace.configure(value)}
            onUse={(preset) => session.beginQuickAnnotation(preset)} onClose={() => setQuickOpen(false)}
          />}
          <UpdateDialog session={updates} customUrl={updatePrefs.customUrl}
            configure={() => { setSettingsPage("about"); setSettings(true); }}
            blocked={locked || exportingAnnotations || quickOpen || !!boot.migrationRecovery || savingPreference}
            saveSkip={async skippedVersion => {
              const config = session.getSnapshot().boot!.config;
              return (await workspace.configure({ ...config, updates: { ...updatePrefs, skippedVersion } })).ok;
            }} />
          <Settings
            onCheckUpdates={prefs => { updates.configure(prefs, false); void updates.manual(); }}
            open={settings && !savingPreference}
            onOpenChange={(open) => { setSettings(open); if (!open) setSettingsPage("general"); }}
            initialPage={settingsPage}
            boot={boot}
            onSave={(v) => workspace.configure(v)}
          />
        </div>
      </TooltipProvider>
    </ShortcutProvider>
  );
}
