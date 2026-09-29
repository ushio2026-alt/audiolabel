import { useTheme } from "./features/settings/use-theme";
import { editorDefaults } from "./features/settings/settings-model";
import { invoke } from "@tauri-apps/api/core";
import { resolveBindings } from "./features/shortcuts/shortcuts";
import {
  KeyboardActions,
  ShortcutProvider,
} from "./features/shortcuts/ShortcutContext";
import { ListeningSession } from "./features/timeline/listening-session";
import { updatePlaybackView } from "./features/timeline/playback-view";
import { HoverCard } from "./components/ui/hover-card";
import { t, useLocale } from "./lib/i18n";
import { AppearanceRoot } from "./features/settings/AppearanceRoot";
import { updateViewport } from "./features/timeline/viewport-state";
import {
  useRecentSources,
  type RecentSource,
} from "./features/session/recent-sources";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  PanelRight,
  MousePointer2,
  Hand,
  Magnet,
  Tag,
  Undo2,
  Redo2,
  Waves,
  ChevronDown,
  Command as CommandIcon,
} from "lucide-react";
import { Button } from "./components/ui/button";
import {
  IconButton,
  Panel,
  Select,
  TooltipProvider,
  Tooltip,
} from "./components/ui/controls";
import { Dropdown } from "./components/ui/Dropdown";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
  usePanelRef,
} from "./components/ui/resizable";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./components/ui/tabs";
import { AlertDialog, AlertDialogCancel } from "./components/ui/alert-dialog";
import { Toaster } from "./components/ui/sonner";
import { Spinner } from "./components/ui/spinner";
import { notify, useNotice } from "./features/notifications/notifications";
import { Settings } from "./components/Settings";
import { AnnotationSession } from "./features/session/annotation-session";
import { WorkspaceSession } from "./features/session/workspace-session";
import { exportDocument } from "./features/session/export-document";
import { AnnotationDialog } from "./features/workbench/AnnotationDialog";
import { AnnotationTable } from "./features/workbench/AnnotationTable";
import { FilePanel } from "./features/workbench/FilePanel";
import { TitleBar } from "./features/workbench/TitleBar";
import { StatusBar } from "./features/workbench/StatusBar";
const SearchDialog = lazy(() =>
  import("./features/workbench/SearchDialog").then((m) => ({
    default: m.SearchDialog,
  })),
);
import { fileStatuses, statusLabels } from "./features/workbench/file-status";
import { Timeline, type TimelineHandle } from "./features/timeline/Timeline";
import {
  MonitoringControls,
  type MonitoringHandle,
} from "./features/timeline/MonitoringControls";
import { DisplaySettings } from "./features/timeline/DisplaySettings";
import {
  defaultDisplay,
  defaultTimeDisplay,
} from "./features/timeline/display-model";
import type { ViewMode } from "./features/timeline/AudioCanvas";
import type { Range } from "./features/timeline/model";
import type { AppMenu } from "./features/platform/NativeMenus";
import { client, native, errorText } from "./lib/desktop";
import type { Row } from "./lib/contracts";
const emptyRows: Row[] = [];
export default function App() {
  useLocale();
  const session = useMemo(() => new AnnotationSession(client), []);
  const workspace = useMemo(
    () => new WorkspaceSession(client, session),
    [session],
  );
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const work = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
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
  const timeline = useRef<TimelineHandle>(null),
    monitoring = useRef<MonitoringHandle>(null);
  const [settings, setSettings] = useState(false),
    [search, setSearch] = useState(false),
    [deleteConfirm, setDeleteConfirm] = useState(false);
  const [left, setLeft] = useState(true),
    [right, setRight] = useState(true),
    [bottom, setBottom] = useState(true);
  const [section, setSection] = useState<"files" | "history" | "remote">(
    "files",
  );
  const [drawingSettingsOpen, setDrawingSettingsOpen] = useState(false);
  const sizes = useRef({ left: 260, right: 220, table: 168 });
  const leftPanel = usePanelRef();
  const rightPanel = usePanelRef();
  const [pickerError, setPickerError] = useState(""),
    [picking, setPicking] = useState(false);
  const [mode, setMode] = useState<ViewMode>("waveform"),
    [tool, setTool] = useState<"select" | "pan">("select");
  const [snap, setSnap] = useState(true),
    [markers, setMarkers] = useState(true),
    [display, setDisplay] = useState(defaultDisplay),
    [timeDisplay, setTimeDisplay] = useState(defaultTimeDisplay);
  useEffect(() => {
    if (!boot) return;
    const preferences = editorDefaults(boot.config);
    setDisplay(preferences.display);
    setTimeDisplay(preferences.time);
    setMode(preferences.mode);
    setSnap(preferences.snap);
    setMarkers(preferences.markers);
  }, [boot?.config.editor]);
  const locked =
      state.phase !== "idle" ||
      work.busy ||
      picking ||
      state.configuring ||
      !!draft,
    ready = !!opened?.document && !locked,
    canAnnotate = ready && opened?.audio.channels === 1,
    canAddAnnotation = canAnnotate && selection[1] > selection[0];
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
  const select = useCallback((i: number) => session.select(i), [session]);
  const edit = useCallback((i: number) => session.beginEdit(i), [session]);
  const add = useCallback(() => session.beginEdit(), [session]);
  const selectTime = useCallback(
    (v: Range) => session.setSelection(v),
    [session],
  );
  const {
    recent,
    rememberDirectory,
    clear: clearRecent,
  } = useRecentSources(active, setPickerError);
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
      };
      leftPanel.current?.resize(boot.config.workspace.leftWidth);
      rightPanel.current?.resize(boot.config.workspace.rightWidth);
    }
  }, [boot?.config.workspace.leftWidth, boot?.config.workspace.rightWidth]);
  const theme = useTheme(boot?.config.workspace.theme ?? "dark");
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    const pending = !!draft || state.phase === "saving";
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
            setPickerError(t("请先保存或放弃当前标注编辑，再关闭窗口。"));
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
  }, [draft, state.phase]);
  const navigate = useCallback(
    (delta: number) => {
      const w = workspace.getSnapshot(),
        s = session.getSnapshot(),
        t = w.tabs.find((t) => t.id === w.activeId);
      const index = t?.files.findIndex((f) => f.id === s.active?.id) ?? -1;
      const f = t?.files[index + delta];
      if (f && t) void workspace.openFile(t.id, f.id);
    },
    [workspace, session],
  );
  useNotice(error?.message, "error", "session-error", error);
  useNotice(pickerError, "error", "picker-error");
  useNotice(work.error, "error", "workspace-error");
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
        <p>{error ? t("工作台加载失败") : t("正在加载工作台…")}</p>
        {error && (
          <Button onClick={() => void session.initialize()}>{t("重试")}</Button>
        )}
      </div>
    );
  const changeTheme = () =>
    void session.configure({
      ...boot.config,
      workspace: {
        ...boot.config.workspace,
        theme: theme === "dark" ? "light" : "dark",
      },
    });
  const exportCurrent = async () => {
    if (!active || !opened?.document || locked) return;
    setPicking(true);
    setPickerError("");
    const r = await exportDocument(active, opened.document);
    if (!r.ok) setPickerError(r.message);
    else if (r.message !== "已取消导出")
      notify("success", r.message, "export-success");
    setPicking(false);
  };
  const toggleSection = (value: typeof section) => {
    if (section === value) setLeft((v) => !v);
    else {
      setSection(value);
      setLeft(true);
    }
  };
  const selectRelative = (delta: number) => {
    const ordered = rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => Number(a.row.start_sec) - Number(b.row.start_sec));
    const i = ordered.findIndex((r) => r.index === selected);
    const next =
      ordered[
        i < 0
          ? delta > 0
            ? 0
            : ordered.length - 1
          : Math.max(0, Math.min(ordered.length - 1, i + delta))
      ];
    if (next) select(next.index);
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
          action: () => {},
          disabled: locked,
          children: [
            ...(recent.length
              ? recent.map((source) => ({
                  label: `${t(source.kind === "directory" ? "目录" : "文件")} · ${source.path}`,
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
          id: "export",
          label: t("导出标注 JSON…"),
          action: () => void exportCurrent(),
          disabled: !ready,
        },
        {
          separatorBefore: true,
          id: "search",
          label: t("搜索文件与命令…"),
          action: () => setSearch(true),
          disabled: !!draft,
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
          action: () => setMarkers((v) => !v),
        },
        {
          id: "snap",
          label: t("吸附标注边界"),
          checked: snap,
          action: () => setSnap((v) => !v),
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
          action: () => timeline.current?.play(),
          disabled: !ready,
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
          action: () => navigate(-1),
          disabled:
            locked ||
            !tab ||
            tab.files.findIndex((f) => f.id === active?.id) <= 0,
        },
        {
          id: "next",
          label: t("下一个文件"),
          action: () => navigate(1),
          disabled:
            locked ||
            !tab ||
            tab.files.findIndex((f) => f.id === active?.id) >=
              tab.files.length - 1,
        },
      ],
    },
    {
      label: t("窗口"),
      items: [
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
          action: () => {
            setLeft(true);
            setRight(true);
            setBottom(true);
            sizes.current = { left: 260, right: 220, table: 168 };
          },
        },
      ],
    },
  ];
  menus
    .find((m) => m.label === t("视图"))!
    .items.push(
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
        disabled: !ready || mode === "spectrum",
      },
      {
        id: "amplitudeDown",
        label: t("缩小波形幅度"),
        action: () => timeline.current?.zoomAmplitude(0.5),
        disabled: !ready || mode === "spectrum",
      },
    );
  menus
    .find((m) => m.label === t("播放"))!
    .items.push(
      {
        id: "pause",
        separatorBefore: true,
        label: t("暂停试听"),
        action: () => timeline.current?.pause(),
        disabled: !ready,
      },
      {
        id: "start",
        label: t("回到文件起点"),
        action: () => timeline.current?.seek(0),
        disabled: !ready,
      },
      {
        id: "end",
        label: t("跳到文件末尾"),
        action: () => timeline.current?.seek(opened?.audio.duration ?? 0),
        disabled: !ready,
      },
      {
        id: "rewind",
        label: t("快退（视窗十分之一）"),
        action: () => timeline.current?.seekRelative(-1),
        disabled: !ready,
      },
      {
        id: "forward",
        label: t("快进（视窗十分之一）"),
        action: () => timeline.current?.seekRelative(1),
        disabled: !ready,
      },
      {
        id: "selectionStart",
        separatorBefore: true,
        label: t("跳到选区起点"),
        action: () => timeline.current?.seek(selection[0]),
        disabled: !ready,
      },
      {
        id: "selectionEnd",
        label: t("跳到选区终点"),
        action: () => timeline.current?.seek(selection[1]),
        disabled: !ready,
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
        action: () => setTool("select"),
        disabled: !ready,
      },
      {
        id: "panTool",
        label: t("平移工具"),
        checked: tool === "pan",
        action: () => setTool("pan"),
        disabled: !ready,
      },
      {
        id: "drawingSettings",
        label: t("绘制设置"),
        action: () => setDrawingSettingsOpen(true),
        disabled: !ready,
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
      {
        id: "gainUp",
        label: t("提高输出增益"),
        action: () =>
          adjustMix((v) => ({ gainDb: Math.min(12, v.gainDb + 1) })),
        disabled: !ready,
      },
      {
        id: "gainDown",
        label: t("降低输出增益"),
        action: () =>
          adjustMix((v) => ({ gainDb: Math.max(-36, v.gainDb - 1) })),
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
        action: () => listening.update({ gainDb: 0, pan: 0 }),
        disabled: !ready,
      },
    );
  const bindings = resolveBindings(boot.config.shortcuts);
  for (const menu of menus)
    for (const item of menu.items) {
      if (item.id) item.shortcut = bindings[item.id];
      if (settings || search || deleteConfirm) item.disabled = true;
    }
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
        items={menus.flatMap((m) => m.items)}
        blocked={locked || search || settings || deleteConfirm}
      />
      <TooltipProvider delayDuration={300}>
        <div className="app-shell">
          <TitleBar
            platform={boot.platform ?? "browser"}
            menus={menus}
            theme={theme}
            left={left}
            canBack={!locked && !!tab && tab.cursor > 0}
            canForward={!locked && !!tab && tab.cursor < tab.visits.length - 1}
            onBack={() => void workspace.visit(-1)}
            onForward={() => void workspace.visit(1)}
            onLeft={() => setLeft((v) => !v)}
            onSearch={() => setSearch(true)}
            onTheme={changeTheme}
            onError={setPickerError}
          />
          <Toaster />
          {(work.busy ||
            picking ||
            state.configuring ||
            state.phase !== "idle") && (
            <div className="workspace-busy" role="status">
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
                icon={<SettingsIcon size={22} />}
                side="right"
                items={[
                  {
                    id: "settings",
                    label: t("设置…"),
                    action: () => setSettings(true),
                    disabled: locked,
                  },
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
                    label: t("恢复默认布局"),
                    action: () => {
                      setLeft(true);
                      setRight(true);
                      setBottom(true);
                    },
                  },
                ]}
              />
            </nav>
            <ResizablePanelGroup orientation="horizontal" id="workspace-panels">
              {left && (
                <ResizablePanel
                  id="files"
                  panelRef={leftPanel}
                  defaultSize={sizes.current.left}
                  minSize={180}
                  maxSize="35%"
                  onResize={(size) => (sizes.current.left = size.inPixels)}
                >
                  <aside className="left-sidebar">
                    <div
                      className="sidebar-content"
                      hidden={section !== "files"}
                    >
                      <Tabs
                        className="workspace-tab-root"
                        value={work.activeId ?? ""}
                        onValueChange={(id) => void workspace.switchTab(id)}
                      >
                        <TabsList
                          className="workspace-tabs"
                          aria-label={t("文件工作区")}
                        >
                          {work.tabs.map((workspaceItem) => (
                            <div
                              className={`workspace-tab ${workspaceItem.id === work.activeId ? "active" : ""}`}
                              key={workspaceItem.id}
                            >
                              <Tooltip content={workspaceItem.name}>
                                <TabsTrigger asChild value={workspaceItem.id}>
                                  <Button
                                    aria-selected={
                                      workspaceItem.id === work.activeId
                                    }
                                    variant="ghost"
                                    disabled={locked}
                                  >
                                    <FolderOpen size={14} />
                                    <span>{workspaceItem.name}</span>
                                  </Button>
                                </TabsTrigger>
                              </Tooltip>
                              <IconButton
                                label={t("关闭工作区 {0}", [
                                  workspaceItem.name,
                                ])}
                                disabled={locked}
                                onClick={() =>
                                  void workspace.closeTab(workspaceItem.id)
                                }
                              >
                                <X size={13} />
                              </IconButton>
                            </div>
                          ))}
                          <Dropdown
                            label={t("打开新工作区")}
                            icon={<Plus size={18} />}
                            items={newItems}
                            disabled={locked}
                          />
                        </TabsList>
                        {tab ? (
                          <TabsContent
                            className="workspace-tab-content"
                            value={tab.id}
                          >
                            <FilePanel
                              tab={tab}
                              activeId={active?.id}
                              statuses={statuses}
                              durations={state.durations}
                              disabled={locked}
                              onOpen={(f) =>
                                void workspace.openFile(tab.id, f.id)
                              }
                              onChange={(v) => workspace.updateTab(v)}
                            />
                          </TabsContent>
                        ) : (
                          <div className="empty-state">
                            <FolderOpen size={28} />
                            <p>{t("打开目录或音频文件")}</p>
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
                      <Panel title={t("操作历史")} className="history-panel">
                        <div className="history-list">
                          {state.history.length ? (
                            state.history.map((item, i) => (
                              <div
                                key={i}
                                className={`history-item ${item.applied ? "" : "undone"}`}
                              >
                                <History size={14} />
                                <span>{t(item.label)}</span>
                                <small>
                                  {item.applied ? t("已保存") : t("已撤销")}
                                </small>
                              </div>
                            ))
                          ) : (
                            <div className="empty-state">
                              <History size={28} />
                              <p>{t("暂无标注操作")}</p>
                              <small>{t("成功保存后显示在这里")}</small>
                            </div>
                          )}
                        </div>
                        <div className="panel-footnote">
                          {t("当前文件会话 · 最多 20 步 / 4 MiB")}
                        </div>
                      </Panel>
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
                </ResizablePanel>
              )}
              {left && <ResizableHandle aria-label={t("调整左侧栏宽度")} />}
              <ResizablePanel id="editor" minSize={300}>
                <main className="editor-column">
                  {active && opened ? (
                    <>
                      <header className="editor-heading">
                        <FileAudio2 size={17} />
                        <HoverCard
                          content={
                            <>
                              <strong>{active.name}</strong>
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
                                <dt>{t("路径")}</dt>
                                <dd>{active.path}</dd>
                              </dl>
                            </>
                          }
                        >
                          <h1 tabIndex={0}>{active.name}</h1>
                        </HoverCard>
                        <IconButton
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
                          <Select
                            label={t("绘制视图")}
                            value={mode}
                            onChange={(v) => setMode(v as ViewMode)}
                            trigger={
                              <>
                                <Waves size={17} />
                                <ChevronDown size={12} />
                              </>
                            }
                            options={[
                              { value: "waveform", label: t("波形") },
                              { value: "spectrum", label: t("频谱") },
                              { value: "both", label: t("多视图") },
                            ]}
                          />
                          <span className="toolbar-separator" />
                          {[
                            {
                              name: t("选择工具"),
                              icon: MousePointer2,
                              pressed: tool === "select",
                              action: () => setTool("select"),
                            },
                            {
                              name: t("平移工具"),
                              icon: Hand,
                              pressed: tool === "pan",
                              action: () => setTool("pan"),
                            },
                            {
                              name: t("吸附工具"),
                              icon: Magnet,
                              pressed: snap,
                              action: () => setSnap((v) => !v),
                            },
                            {
                              name: t("显示标注"),
                              icon: Tag,
                              pressed: markers,
                              action: () => setMarkers((v) => !v),
                            },
                          ].map((i) => (
                            <IconButton
                              key={i.name}
                              label={i.name}
                              aria-pressed={i.pressed}
                              onClick={i.action}
                            >
                              <i.icon size={17} />
                            </IconButton>
                          ))}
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
                            ref={monitoring}
                            session={listening}
                          />
                          <DisplaySettings
                            open={drawingSettingsOpen}
                            onOpenChange={setDrawingSettingsOpen}
                            value={display}
                            onChange={setDisplay}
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
                            key={`${tab?.id}/${active.id}`}
                            ref={timeline}
                            fileId={active.id}
                            listening={listening}
                            audio={opened.audio}
                            rows={rows}
                            selection={selection}
                            selected={selected}
                            mode={mode}
                            display={display}
                            timeDisplay={timeDisplay}
                            onTimeDisplay={setTimeDisplay}
                            theme={theme}
                            tool={tool}
                            snap={snap}
                            markers={markers}
                            initialView={
                              tab?.activeId === active.id ? tab.view : undefined
                            }
                            onViewChange={onView}
                            onSelection={selectTime}
                            onSelect={select}
                            onEdit={edit}
                            onDelete={(i) => {
                              select(i);
                              setDeleteConfirm(true);
                            }}
                            disabled={
                              locked || settings || search || deleteConfirm
                            }
                          />
                        </ResizablePanel>
                        {bottom && (
                          <ResizableHandle aria-label={t("调整标注表高度")} />
                        )}
                        {bottom && (
                          <ResizablePanel
                            id="annotations"
                            defaultSize={sizes.current.table}
                            minSize={100}
                            maxSize="45%"
                            onResize={(size) =>
                              (sizes.current.table = size.inPixels)
                            }
                          >
                            <div className="annotation-dock">
                              {opened.audio.channels > 1 && (
                                <p className="multichannel-notice">
                                  {t(
                                    "多通道文件仅支持查看和试听；标注仅支持单通道文件。",
                                  )}
                                </p>
                              )}
                              <AnnotationTable
                                timeDisplay={timeDisplay}
                                rows={rows}
                                template={boot.template}
                                selected={selected}
                                disabled={!canAnnotate}
                                canAdd={canAddAnnotation}
                                onSelect={select}
                                onEdit={edit}
                                onAdd={add}
                                onDelete={() => setDeleteConfirm(true)}
                                onExport={() => void exportCurrent()}
                                onClose={() => setBottom(false)}
                              />
                            </div>
                          </ResizablePanel>
                        )}
                      </ResizablePanelGroup>
                    </>
                  ) : (
                    <div className="editor-empty">
                      <AudioLines size={40} />
                      <h1>
                        {locked ? t("正在打开音频…") : t("选择音频，开始标注")}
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
              {right && (
                <ResizablePanel
                  id="extensions"
                  panelRef={rightPanel}
                  defaultSize={sizes.current.right}
                  minSize={180}
                  maxSize="30%"
                  onResize={(size) => (sizes.current.right = size.inPixels)}
                >
                  <aside className="right-sidebar">
                    <div className="sidebar-heading">
                      <span>
                        <PanelRight size={15} />
                        {t("扩展")}
                      </span>
                      <IconButton
                        label={t("关闭右侧栏")}
                        onClick={() => setRight(false)}
                      >
                        <X size={16} />
                      </IconButton>
                    </div>
                    <div className="empty-state">
                      <CommandIcon size={30} />
                      <p>{t("敬请期待")}</p>
                    </div>
                  </aside>
                </ResizablePanel>
              )}
            </ResizablePanelGroup>
          </div>
          <StatusBar
            name={active?.name}
            status={
              active ? statusLabels[statuses[active.id] ?? "pending"] : ""
            }
            duration={opened?.audio.duration ?? 0}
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
          {draft && (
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
          <Settings
            open={settings}
            onOpenChange={setSettings}
            boot={boot}
            onSave={(v) => session.configure(v)}
          />
        </div>
      </TooltipProvider>
    </ShortcutProvider>
  );
}
