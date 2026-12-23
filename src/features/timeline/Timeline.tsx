import { TimeSelection, timeStrokeLeft } from "./TimeSelection";
import { bindViewportGestures, defaultViewportPreferences, followPlayheadView, focusView, revealAnnotationView, type ViewportPreferences } from "./viewport-navigation";
import { SelectionActions } from "./SelectionActions";
import { AnnotationBounds, type NudgeBoundary } from "./AnnotationBounds";
import { ChannelLayout } from "./channel-layout";
import { Dropdown } from "../../components/ui/Dropdown";
import { ChevronDown, AudioWaveform, ChartNoAxesColumn, Rows2 } from "lucide-react";
import { createPortal } from "react-dom";
import { ChannelSelectionControls } from "./ChannelSelectionControls";
import { ReferenceLines, defaultReferences, type ReferenceSettings } from "./reference-lines";
import { ReferenceOverlay } from "./ReferenceOverlay";
import { observeSettledSize } from "../../components/ui/panel-motion";
import { RotateCcw } from "lucide-react";
import { OutputMeters } from "./OutputMeters";
import { labelFor } from "../templates/template-model";
import type { Template } from "../../lib/contracts";
import { markersInView, type MarkerStyle } from "./marker-layout";
import { MarkerOverlay } from "./MarkerOverlay";
import { ListeningSession } from "./listening-session";
import { type OpeningSpectrum, ViewportAnalysis, overviewAnalysis } from "./viewport-analysis";
import { defaultPlaybackPreferences, type PlaybackPreferences } from "./playback-preferences";
import { timeTickSteps } from "./display-model";
import { SelectionGesture } from "./selection-gesture";
import { snapSelectionTime } from "./selection-snapping";
import { updateSelectionPreview } from "./selection-preview";
import { t, useLocale } from "../../lib/i18n";
import { Spinner } from "../../components/ui/spinner";
import { useNotice } from "../notifications/notifications";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useImperativeHandle,
  type Ref,
  type ReactNode,
  type CSSProperties,
  type SetStateAction,
} from "react";
import {
  Maximize,
  Play,
  Repeat2,
  Square,
  ZoomIn,
  ZoomOut,
  ScanSearch,
  Focus,
  Pause,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpFromLine,
  ArrowDownToLine,
  Clock3,
  Headphones,
  ArrowLeftFromLine,
  ArrowRightFromLine,
} from "lucide-react";
import {
  IconButton,
  Slider,
  Popover,
  Select,
} from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { client, native } from "../../lib/desktop";
import type { Analysis, AudioSnapshot, Row } from "../../lib/contracts";
import { Overview } from "./Overview";
import type { ViewMode } from "./AudioCanvas";
import { AudioTracks, channelAtPosition } from "./AudioTracks";
import {
  constrainView,
  fractionAt,
  timeAt,
  timeTicks,
  zoomView,
  type Range,
} from "./model";
import {
  formatTime,
  type DisplaySettings,
  type TimeDisplay,
} from "./display-model";
import { TransportSession } from "./transport-session";
import { updatePlaybackView } from "./playback-view";
export type TimelineHandle = {
  audition: (edge: "start" | "end") => void;
  addDivider: () => void;
  clearDividers: () => void;
  cancelDivider: () => boolean;
  resetCanvas: () => void;
  centerPlayhead: () => void;
  toggleAllChannels: () => void;
  openAuditionSettings: () => void;
  openTimeSettings: () => void;
  getPosition: () => number;
  toggleLoop: () => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  fit: () => void;
  zoomSelection: () => void;
  revealAnnotation: (range: Range) => void;
  focusView: () => void;
  seek: (position: number) => void;
  nudgeBoundary: NudgeBoundary;
  seekRelative: (direction: number) => void;
  zoom: (factor: number) => void;
  zoomAmplitude: (factor: number) => void;
};
export const Timeline = memo(function Timeline({
  openingSpectrum,
  fileId,
  channelControlsHost,
  onChannelsChange,
  committedChannels,
  annotationChannel = 1,
  referenceSettings = defaultReferences,
  template,
  templateBound = true,
  listening,
  audio,
  rows,
  selection,
  selected,
  mode,
  display,
  timeDisplay,
  onTimeDisplay,
  theme,
  onSelection,
  onSelect,
  onEdit,
  onTimingChange,
  onCancelTiming,
  timingEditing = false,
  timingActions,
  disabled,
  suspendPlayback = disabled,
  playbackPreferences = defaultPlaybackPreferences,
  viewportPreferences = defaultViewportPreferences,
  tool,
  snap,
  snapReferences = true,
  markers,
  rulerSelection = true,
  hideSelectionPlayhead = true,
  boundaryStepMs = 1,
  showOffscreenAnnotations = true,
  markerStyle,
  annotationCountFormat = "compact",
  annotationCountMode = "offscreen",
  markerIcon,
  onViewChange,
  onWaveformVisibilityChange,
  initialView,
  onDelete,
  ref,
}: {
  openingSpectrum?: OpeningSpectrum;
  channelControlsHost?: HTMLElement | null;
  committedChannels: number[];
  onChannelsChange: (channels: number[], fileId: string, wholeTracks?: boolean) => void;
  annotationChannel?: number;
  template: Template;
  templateBound?: boolean;
  referenceSettings?: ReferenceSettings;
  initialView?: Range;
  ref?: Ref<TimelineHandle>;
  onDelete: (index: number) => void;
  fileId: string;
  listening: ListeningSession;
  audio: AudioSnapshot;
  rows: Row[];
  selection: Range;
  selected: number | null;
  mode: ViewMode;
  display: DisplaySettings;
  timeDisplay: TimeDisplay;
  onTimeDisplay: (v: Partial<TimeDisplay>) => void;
  theme: string;
  tool: "select" | "pan";
  snap: boolean;
  snapReferences?: boolean;
  markers: boolean;
  rulerSelection?: boolean;
  hideSelectionPlayhead?: boolean;
  boundaryStepMs?: number;
  showOffscreenAnnotations?: boolean;
  markerStyle?: Partial<MarkerStyle>;
  annotationCountFormat?: "compact" | "detailed";
  annotationCountMode?: "offscreen" | "all";
  markerIcon?: import("../workbench/FileStatusIcon").CustomIconValue | null;
  onViewChange: (range: Range) => void;
  onWaveformVisibilityChange?: (visible: boolean) => void;
  onSelection: (range: Range, channels?: number[]) => void;
  onSelect: (index: number) => void;
  onEdit: (index: number) => void;
  onTimingChange?: (index: number, range: Range) => void;
  onCancelTiming?: () => void;
  timingEditing?: boolean;
  timingActions?: (range: Range) => ReactNode;
  disabled: boolean;
  suspendPlayback?: boolean;
  playbackPreferences?: PlaybackPreferences;
  viewportPreferences?: ViewportPreferences;
}) {
  useLocale();
  const references = useMemo(() => new ReferenceLines(), [fileId]);
  const referenceState = useSyncExternalStore(references.subscribe, references.getSnapshot);
  useLayoutEffect(() => { references.configure(referenceSettings.maxLines); }, [references, referenceSettings.maxLines]);
  useEffect(() => { references.cancel(); }, [references, tool, disabled]);
  const [timeSettingsOpen, setTimeSettingsOpen] = useState(false);
  const timeFormat = timeDisplay.format;
  const clockText = (v: number) => formatTime(v, timeDisplay);
  const tickStep = timeDisplay.tickStep ?? 0;
  const [amplitudeZoom, setAmplitudeZoom] = useState(1);
  const [view, renderView] = useState<Range>(() => constrainView(...(initialView ?? [0, audio.duration]), audio.duration));
  const viewRef = useRef(view);
  const navigation = useRef<ReturnType<typeof bindViewportGestures> | null>(null);
  const applyView = useCallback((value: SetStateAction<Range>) => {
    const next = typeof value === "function" ? value(viewRef.current) : value;
    const bounded = constrainView(...next, audio.duration);
    if (bounded[0] === viewRef.current[0] && bounded[1] === viewRef.current[1]) return;
    viewRef.current = bounded;
    renderView(bounded);
  }, [audio.duration]);
  const setView = useCallback((value: SetStateAction<Range>) => {
    navigation.current?.cancel();
    applyView(value);
  }, [applyView]);
  useEffect(() => onViewChange(view), [view, onViewChange]);
  const panAnchor = useRef<
    | {
        x: number;
        view: Range;
      }
    | undefined
  >(undefined);
  const [analysis, setAnalysis] = useState<Analysis | undefined>(() =>
    overviewAnalysis(audio),
  );
  const [analysisPending, setAnalysisPending] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [retry, setRetry] = useState(0);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const openingView = useRef<Range>(initialView ?? [0, audio.duration]);
  const [tracksHeight, setTracksHeight] = useState<number>();
  const [size, setSize] = useState({
    width: 0,
    viewportHeight: 300,
  });
  const transport = useMemo(
    () => new TransportSession(client, fileId, audio.duration, listening.preparePlayback),
    [fileId, audio.duration, listening],
  );
  const {
    position,
    nextPosition,
    showIdlePlayhead,
    playing,
    starting,
    meter,
    error: playError,
  } = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const [loop, setLoop] = useState(false);
  const [auditionSettingsOpen, setAuditionSettingsOpen] = useState(false);
  const [boundaryPadding, setBoundaryPadding] = useState("0.25");
  transport.loop = loop;
  transport.pauseOnSelectionChange = playbackPreferences.pauseOnSelectionChange;

  const { value: sourceMix } = useSyncExternalStore(
    listening.subscribe,
    listening.getSnapshot,
  );
  // A file owns its presentation; changing the global view applies to all source channels.
  const channelLayout = useMemo(() => new ChannelLayout(audio.channels, mode), [fileId, audio.channels]);
  const channelViews = useSyncExternalStore(channelLayout.subscribe, channelLayout.getSnapshot);
  useLayoutEffect(() => channelLayout.configureMode(mode), [channelLayout, mode]);
  const needsSpectrum = channelViews.modes.some(view => view !== "waveform");
  const hasWaveform = channelViews.modes.some(view => view !== "spectrum");
  useLayoutEffect(() => { onWaveformVisibilityChange?.(hasWaveform); }, [hasWaveform, onWaveformVisibilityChange]);
  const [previewChannels, setPreviewChannels] = useState<number[] | null>(null);
  const channelSelection = previewChannels ?? committedChannels;
  const channelAnchor = useRef<number | undefined>(undefined);
  const channelSelectionRef = useRef(channelSelection);
  channelSelectionRef.current = channelSelection;
  const pointerChannel = (y: number) => {
    const lanes = Array.from(plot.current!.querySelectorAll<HTMLElement>("[data-audio-channel]"));
    const position = channelAtPosition(y, lanes.map(lane => lane.getBoundingClientRect()));
    return Number(lanes[position]?.dataset.audioChannel ?? 0);
  };
  const selectChannels = (first: number, last: number) => {
    const channels = channelLayout.range(first, last);
    if (channels.length === channelSelectionRef.current.length && channels.every((v, i) => v === channelSelectionRef.current[i])) return;
    channelSelectionRef.current = channels;
    setPreviewChannels(channels);
  };
  const toggleAllChannels = useCallback(() => {
    void transport.stop(false);
    onChannelsChange(committedChannels.length === audio.channels ? [] : Array.from({ length: audio.channels }, (_, i) => i), fileId);
  }, [transport, onChannelsChange, committedChannels, audio.channels, fileId]);
  const toggleChannel = (
    index: number,
    field: "mutedChannels" | "soloChannels",
  ) =>
    listening.update({
      [field]: ((sourceMix[field] ?? 0) ^ (1 << index)) >>> 0,
    });
  useNotice(playError, "error", "playback-error");
  useNotice(analysisError, "error", "analysis-error");
  const ticks = useMemo(
    () => timeTicks(view, size.width, Number(tickStep)),
    [view, size.width, tickStep],
  );
  const rulerLabels = useMemo(() => {
    const labels = new Set<number>();
    let last = -Infinity;
    for (const tick of ticks) {
      if (
        tick.major &&
        tick.fraction * size.width - last >= (timeFormat === "clock" ? 84 : 44)
      ) {
        labels.add(tick.time);
        last = tick.fraction * size.width;
      }
    }
    return labels;
  }, [ticks, size.width, timeFormat]);
  const plot = useRef<HTMLDivElement>(null);
  const capturedPointer = useRef<number | undefined>(undefined);
  const lastPlayingPosition = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!playing || !playbackPreferences.followPlayhead) {
      lastPlayingPosition.current = null;
      return;
    }
    if (capturedPointer.current === undefined && !navigation.current?.isInteracting()) {
      const next = followPlayheadView(viewRef.current, lastPlayingPosition.current, position, audio.duration);
      if (next !== viewRef.current) applyView(next);
    }
    lastPlayingPosition.current = position;
  }, [playing, position, playbackPreferences.followPlayhead, audio.duration, applyView]);
  const selectionCommit = useRef(onSelection);
  selectionCommit.current = onSelection;
  const [selecting, setSelecting] = useState(false);
  const activeAnnotation = selecting ? null : selected;
  const [selectionPreview, setSelectionPreview] = useState<Range | null>(null);
  // The rendered range is also the playback snapshot; unfinished input stays in the gesture.
  const [boundaryPreview, setBoundaryPreview] = useState<Range | null>(null);
  const currentSelection = boundaryPreview ?? selectionPreview ?? selection;
  // The button follows the drawn file range, independent of how it was selected or zoomed.
  const fullRange = (!selecting || !!selectionPreview) && audio.duration > 0 &&
    currentSelection[0] === 0 && currentSelection[1] === audio.duration;
  const toggleWholeTrack = (index: number) => {
    void transport.stop(false);
    const previous = fullRange ? channelSelection : [];
    const next = previous.includes(index) ? previous.filter(channel => channel !== index) : [...previous, index];
    onChannelsChange(next, fileId, true);
  };
  const gesture = useMemo(
    () =>
      new SelectionGesture(
        (range) => {
          setSelectionPreview(range);
          updateSelectionPreview(range);
        },
        (range) => {
          selectionCommit.current(range, channelSelectionRef.current);
        },
        undefined,
        () => transport.beginSelection(),
      ),
    [transport],
  );
  const releasePointer = useCallback(() => {
    setSelecting(false);
    setPreviewChannels(null);
    const id = capturedPointer.current;
    capturedPointer.current = undefined;
    channelAnchor.current = undefined;
    panAnchor.current = undefined;
    if (id !== undefined && plot.current?.hasPointerCapture(id))
      plot.current.releasePointerCapture(id);
  }, []);
  const cancelInteraction = useCallback(() => {
    gesture.cancel();
    releasePointer();
  }, [gesture, releasePointer]);
  useEffect(() => {
    window.addEventListener("blur", cancelInteraction);
    return () => {
      window.removeEventListener("blur", cancelInteraction);
      cancelInteraction();
    };
  }, [cancelInteraction]);
  useEffect(() => { if (referenceState.armed) cancelInteraction(); }, [cancelInteraction, referenceState.armed]);
  useEffect(() => {
    updatePlaybackView({ position, playing, loop });
  }, [position, playing, loop]);
  useEffect(
    () => () => updatePlaybackView({ position: 0, playing: false }),
    [],
  );
  const analysisSession = useMemo(
    () => openingSpectrum?.forFile(fileId, audio) ?? new ViewportAnalysis(client, fileId, audio),
    [openingSpectrum, fileId, audio],
  );
  useEffect(() => () => analysisSession.dispose(), [analysisSession]);
  useLayoutEffect(() => {
    const element = plot.current;
    if (!element) return;
    const surface = element.querySelector<HTMLElement>(".plot-overlays")!;
    const measure = () => {
      const width = Math.max(1, surface.getBoundingClientRect().width);
      const viewport = element.parentElement;
      const viewportHeight = viewport?.clientHeight ?? 300;
      // Match the actual plot width when native scrollbars consume inline space.
      element.closest<HTMLElement>(".timeline")?.style.setProperty(
        "--plot-scrollbar", `${viewport ? viewport.offsetWidth - viewport.clientWidth : 0}px`,
      );
      setSize(previous => previous.width === width && previous.viewportHeight === viewportHeight ? previous : { width, viewportHeight });
    };
    return observeSettledSize([element, surface, ...(element.parentElement ? [element.parentElement] : [])], measure);
  }, []);
  const analysisPixels = size.width <= 0 ? 0 : !needsSpectrum ? 1024 : Math.max(128, Math.min(4096, Math.ceil(size.width * Math.min(window.devicePixelRatio || 1, 2) / 128) * 128));
  useLayoutEffect(() => openingSpectrum?.attach(analysisSession,
    mode !== "waveform" && needsSpectrum && analysisPixels > 0
      ? { pixels: analysisPixels, fftSize: display.fftSize, zeroPadding: display.zeroPadding }
      : undefined), [openingSpectrum, analysisSession, mode, needsSpectrum, analysisPixels, display.fftSize, display.zeroPadding]);
  const presentedAnalysis = analysisSession.preview({ view, spectral: needsSpectrum, fftSize: display.fftSize,
    zeroPadding: display.zeroPadding, pixels: analysisPixels }) ?? analysis;
  useEffect(() => {
    if (analysisPixels === 0) return;
    setAnalysisError("");
    setAnalysisPending(false);
    const pendingTimer = setTimeout(() => setAnalysisPending(true), 240);
    analysisSession.request(
      { view, spectral: needsSpectrum, fftSize: display.fftSize, zeroPadding: display.zeroPadding, pixels: analysisPixels, debounceMs: viewportPreferences.analysisDelayMs },
      (result) => {
        clearTimeout(pendingTimer);
        setAnalysisPending(false);
        if (result instanceof Error) setAnalysisError(result.message);
        else setAnalysis(result);
      },
    );
    return () => { clearTimeout(pendingTimer); analysisSession.cancel(); };
  }, [view, needsSpectrum, display.fftSize, display.zeroPadding, analysisPixels, analysisSession, retry, viewportPreferences.analysisDelayMs]);
  useLayoutEffect(() => {
    transport.activate();
    return () => transport.dispose();
  }, [transport]);
  useLayoutEffect(() => {
    // Stage the same complete pair supplied to the drawing, before this render is painted.
    // Preview frames remain local; this never commits the annotation document.
    transport.select(currentSelection, channelSelection);
  }, [currentSelection, channelSelection, transport]);
  useEffect(() => {
    if (disabled) {
      cancelInteraction();
    }
  }, [disabled, cancelInteraction]);
  useEffect(() => {
    if (suspendPlayback) void transport.stop(false);
  }, [suspendPlayback, transport]);
  const play = useCallback(() => {
    if (disabled) return;
    const { playing, starting } = transport.getSnapshot();
    if (playing || starting) void transport.stop();
    else void transport.play(currentSelection, channelSelection);
  }, [disabled, transport, currentSelection, channelSelection]);
  const seek = useCallback((next: number) => {
    const target = Math.max(0, Math.min(audio.duration, next));
    transport.seek(target, currentSelection);
    setView(current => revealAnnotationView(current, [target, target], audio.duration));
  }, [transport, currentSelection, audio.duration, setView]);
  const seekRelative = useCallback((direction: number) => {
    const cursor = transport.getSnapshot();
    seek((cursor.nextPosition ?? cursor.position) + direction * (view[1] - view[0]) / 10);
  }, [transport, seek, view]);
  const focusCurrentView = useCallback(() => {
    if (disabled || capturedPointer.current !== undefined || navigation.current?.isInteracting()) return;
    const cursor = transport.getSnapshot();
    setView(v => focusView(v, currentSelection, cursor.nextPosition ?? cursor.position, audio.duration, viewportPreferences));
  }, [disabled, currentSelection, transport, audio.duration, viewportPreferences, setView]);
  useLayoutEffect(() => {
    const element = plot.current;
    if (!element || disabled) return;
    const binding = bindViewportGestures(element, {
      duration: audio.duration, read: () => viewRef.current, write: applyView,
      allowed: () => capturedPointer.current === undefined,
      bounds: () => element.querySelector<HTMLElement>(".plot-overlays")!.getBoundingClientRect(),
      wheelZoom: viewportPreferences.wheelZoom,
    });
    navigation.current = binding;
    return () => { binding.dispose(); navigation.current = null; };
  }, [audio.duration, disabled, applyView, viewportPreferences.wheelZoom]);
  const centerPlayhead = useCallback(() => {
    setView(current => {
      const halfWidth = (current[1] - current[0]) / 2;
      return constrainView(position - halfWidth, position + halfWidth, audio.duration);
    });
  }, [setView, position, audio.duration]);
  const resetCanvas = useCallback(() => {
    cancelInteraction();
    setView([...openingView.current]);
    setAmplitudeZoom(1);
    channelLayout.resetOrder();
    setTracksHeight(undefined);
    setLayoutVersion((version) => version + 1);
    plot.current?.parentElement?.scrollTo({
      top: 0,
      behavior: "instant",
    });
  }, [cancelInteraction, channelLayout, setView]);
  const nudgeBoundary = useRef<NudgeBoundary>(null);
  useImperativeHandle(
    ref,
    () => ({
      audition: edge => { if (!disabled) void transport.audition(selection, edge, Number(boundaryPadding), channelSelectionRef.current); },
      addDivider: () => { if (!disabled) references.arm(); },
      clearDividers: references.clear,
      cancelDivider: references.cancel,
      resetCanvas,
      centerPlayhead,
      toggleAllChannels,
      openAuditionSettings: () => setAuditionSettingsOpen(true),
      openTimeSettings: () => setTimeSettingsOpen(true),
      getPosition: () => position,
      toggleLoop: () => setLoop((v) => !v),
      play,
      pause: () => {
        void transport.stop(false);
      },
      stop: () => {
        void transport.stop();
      },
      fit: () => setView([0, audio.duration]),
      revealAnnotation: range => setView(current => revealAnnotationView(current, range, audio.duration)),
      zoomSelection: () => setView(constrainView(...selection, audio.duration)),
      focusView: focusCurrentView,
      seek,
      seekRelative,
      nudgeBoundary: (edge, direction) => nudgeBoundary.current?.(edge, direction) ?? false,
      zoom: (factor) => setView((v) => zoomView(v, factor, audio.duration)),
      zoomAmplitude: (factor) => {
        if (hasWaveform)
          setAmplitudeZoom((v) => Math.max(0.25, Math.min(8, v * factor)));
      },
    }),
    [play, transport, selection, audio.duration, seek, seekRelative, position, view, hasWaveform, resetCanvas, references, disabled, boundaryPadding, focusCurrentView, centerPlayhead, toggleAllChannels, setView],
  );
  const pointerTime = (x: number, selection = false) => {
    const bounds = plot.current!.getBoundingClientRect();
    const offset = x - bounds.left;
    // A fractional plot origin can put the file edge between addressable pointer pixels.
    if (selection && size.width > 2) {
      if (view[0] === 0 && offset < 1) return 0;
      if (view[1] === audio.duration && offset >= size.width - 1) return audio.duration;
    }
    const time = timeAt(offset / size.width, view);
    return snapSelectionTime(time, view, size.width, audio.sampleRate, {
      rows: snap ? rows : [],
      references: selection && snapReferences ? referenceState.lines : [],
    });
  };
  const countRelativeTo = markers && showOffscreenAnnotations && annotationCountMode === "all" ? activeAnnotation : null;
  const { visible: visibleMarkers, before, after } = useMemo(
    () => markersInView(rows, view, countRelativeTo), [rows, view, countRelativeTo]);
  const startX = Math.max(
      0,
      Math.min(1, fractionAt(currentSelection[0], view)),
    ),
    endX = Math.max(
      0,
      Math.min(1, fractionAt(currentSelection[1], view)),
    );
  const spectrum =
    presentedAnalysis?.spectrum ?? presentedAnalysis?.channelAnalyses?.[0]?.spectrum;
  const showPlayhead = !hideSelectionPlayhead || showIdlePlayhead || playing || starting || currentSelection[0] === currentSelection[1];
  const cursorX = fractionAt(playing || starting ? position : selectionPreview?.[0] ?? position, view);
  const nextCursorX = nextPosition === null ? null : fractionAt(nextPosition, view);
  return (
    <div className="timeline" style={{
      "--channel-divider-color": display.channelDividerColor ?? "var(--audio-channel-divider)",
      "--view-divider-color": display.viewDividerColor ?? "var(--audio-view-divider)",
      "--channel-divider-width": `${display.channelDividerWidth}px`,
      "--view-divider-width": `${display.viewDividerWidth}px`,
      "--playhead": display.playheadColor ?? "var(--default-playhead)",
      "--selection-boundary": display.selectionBoundaryColor ?? "var(--accent)",
      "--selection": "color-mix(in srgb, var(--selection-boundary) 16%, transparent)",
      "--reference-line": display.referenceLineColor ?? "var(--default-reference-line)",
    } as CSSProperties}>
      {audio.channels > 1 && channelControlsHost && createPortal(
        <ChannelSelectionControls channels={channelSelection} channelCount={audio.channels} annotationChannel={annotationChannel} disabled={disabled} onSelectAll={toggleAllChannels} />,
        channelControlsHost,
      )}
      <Overview
        audio={audio}
        view={view}
        onChange={setView}
        selection={selection}
        onCenterPlayhead={centerPlayhead}
      />
      <div className="ruler-row">
        <div className="ruler-settings">
          <Popover
            shortcutId="timeSettings"
            label={t("时间格式与刻度设置")}
            open={timeSettingsOpen}
            onOpenChange={setTimeSettingsOpen}
            trigger={<Clock3 size={14} />}
          >
            <label className="setting-label">
              {t("时间格式")}
              <Select
                label={t("时间格式")}
                value={timeFormat}
                onChange={(v) =>
                  onTimeDisplay({
                    format: v as TimeDisplay["format"],
                  })
                }
                options={[
                  { value: "seconds", label: t("秒") },
                  { value: "clock", label: t("时:分:秒") },
                  { value: "milliseconds", label: t("毫秒") },
                ]}
              />
            </label>
            <label className="setting-label">
              {t("小数精度")}
              <Select
                label={t("小数精度")}
                value={timeDisplay.precision}
                onChange={(v) =>
                  onTimeDisplay({
                    precision: v as TimeDisplay["precision"],
                  })
                }
                options={[
                  { value: "auto", label: t("自动") },
                  { value: "3", label: t("3 位") },
                  { value: "6", label: t("6 位") },
                ]}
              />
            </label>
            <label className="setting-label">
              {t("刻度间隔")}
              <Select
                label={t("刻度间隔")}
                value={String(tickStep)}
                onChange={value => onTimeDisplay({ tickStep: Number(value) })}
                options={[
                  { value: "0", label: t("自动") },
                  ...timeTickSteps.filter(v => v !== 0).map((v) => ({
                    value: String(v),
                    label: `${v} s`,
                  })),
                ]}
              />
            </label>
          </Popover>
        </div>
        <div
          className="time-ruler"
          aria-label={t("播放头位置")}
          role="slider"
          tabIndex={0}
          aria-valuemin={0}
          aria-valuemax={audio.duration}
          aria-valuenow={position}
          aria-valuetext={clockText(position)}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(pointerTime(e.clientX));
          }}
          onPointerMove={(e) => {
            if (!disabled && e.currentTarget.hasPointerCapture(e.pointerId))
              seek(pointerTime(e.clientX));
          }}
          onKeyDown={(e) => {
            if (disabled) return;
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
              e.preventDefault();
              seek(
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? audio.duration
                    : (nextPosition ?? position) +
                      ((e.key === "ArrowLeft" ? -1 : 1) * (view[1] - view[0])) /
                        100,
              );
            }
          }}
        >
          {rulerSelection && channelSelection.length > 0 && endX > startX && (
            <TimeSelection start={startX} end={endX} ruler />
          )}
          {ticks.map((t) => (
            <span
              key={t.time}
              className={t.major ? "major" : "minor"}
              style={{ left: `${t.fraction * 100}%` }}
            >
              {rulerLabels.has(t.time) && (
                <b
                  style={{
                    transform:
                      t.fraction < 0.05
                        ? "none"
                        : t.fraction > 0.95
                          ? "translateX(-100%)"
                          : undefined,
                  }}
                >
                  {formatTime(
                    t.time,
                    timeDisplay,
                    Math.max(
                      1,
                      Math.min(6, (t.label.split(".")[1] ?? "").length),
                    ),
                  )}
                </b>
              )}
            </span>
          ))}
        </div>
      </div>
      <div
        className={`plot-row ${audio.channels > 1 ? "multichannel" : ""}`}
        style={{ maxHeight: tracksHeight }}
      >
        <OutputMeters
          height={size.viewportHeight}
          levels={meter.levels}
          peaks={meter.peaks}
          channels={meter.channels}
        />
        <div
          className="plot"
          tabIndex={-1}
          data-markers={markers && visibleMarkers.length > 0}
          data-tool={referenceState.armed ? "divider" : tool}
          ref={plot}
          onPointerDownCapture={(e) => {
            if (!referenceState.armed || disabled || e.button !== 0 ||
              (e.target instanceof Element && e.target.closest(".amplitude-axis,[role=separator],.channel-label,.selection-actions,button"))) return;
            const bounds = plot.current!.getBoundingClientRect();
            if (e.clientX < bounds.left || e.clientX > bounds.left + size.width) return;
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.focus({ preventScroll: true });
            // Placement is exact to a source sample and independent of annotation snapping.
            references.place(timeAt((e.clientX - bounds.left) / size.width, view), audio.duration, audio.sampleRate);
          }}
          onPointerDown={(e) => {
            if (
              disabled || (timingEditing && tool !== "pan") ||
              e.button !== 0 ||
              (e.target instanceof Element &&
                e.target.closest(".amplitude-axis,[role=separator]"))
            )
              return;
            e.preventDefault();
            cancelInteraction();
            e.currentTarget.focus({ preventScroll: true });
            capturedPointer.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            if (tool === "pan") {
              panAnchor.current = { x: e.clientX, view };
              return;
            }
            channelAnchor.current = pointerChannel(e.clientY);
            selectChannels(channelAnchor.current, channelAnchor.current);
            gesture.begin(pointerTime(e.clientX, true), e.clientX);
            setSelecting(true);
          }}
          onPointerMove={(e) => {
            if (disabled || capturedPointer.current !== e.pointerId) return;
            if (panAnchor.current) {
              const { x, view: initial } = panAnchor.current;
              const delta =
                ((x - e.clientX) / size.width) * (initial[1] - initial[0]);
              setView(
                constrainView(
                  initial[0] + delta,
                  initial[1] + delta,
                  audio.duration,
                ),
              );
              return;
            }
            if (gesture.active) {
              if (channelAnchor.current !== undefined)
                selectChannels(
                  channelAnchor.current,
                  pointerChannel(e.clientY),
                );
              gesture.move(pointerTime(e.clientX, true), e.clientX);
            }
          }}
          onPointerUp={(e) => {
            if (capturedPointer.current !== e.pointerId) return;
            if (channelAnchor.current !== undefined)
              selectChannels(channelAnchor.current, pointerChannel(e.clientY));
            gesture.finish(pointerTime(e.clientX, true), e.clientX);
            releasePointer();
          }}
          onPointerCancel={(e) => {
            if (capturedPointer.current === e.pointerId) cancelInteraction();
          }}
          onLostPointerCapture={(e) => {
            if (capturedPointer.current === e.pointerId && !e.currentTarget.hasPointerCapture(e.pointerId))
              cancelInteraction();
          }}
        >
          {presentedAnalysis ? (
            <AudioTracks
              key={layoutVersion}
              analysis={presentedAnalysis}
              channels={audio.channels}
              viewportHeight={size.viewportHeight}
              onHeightChange={setTracksHeight}
              mode={mode}
              channelOrder={channelViews.order}
              channelModes={channelViews.modes}
              theme={theme}
              ticks={ticks}
              amplitudeZoom={amplitudeZoom}
              view={view}
              sampleRate={audio.sampleRate}
              display={display}
              selectedChannels={channelSelection}
              analysisError={!!analysisError}
              selection={[startX, endX]}
              controls={(index) => {
                const full = fullRange && channelSelection.includes(index);
                return (
                  <div
                    className="channel-label"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {audio.channels > 1 && <>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={disabled || timingEditing}
                        aria-label={t("选择通道 {0}", [index + 1])}
                        aria-pressed={
                          channelSelection.includes(index)
                        }
                        onClick={(e) => {
                          void transport.stop(false);
                          const current = channelSelectionRef.current;
                          if (e.shiftKey && current.length) {
                            const anchor = channelViews.order.find(channel => current.includes(channel))!;
                            onChannelsChange([...new Set([...current, ...channelLayout.range(anchor, index)])], fileId);
                          } else {
                            onChannelsChange(current.includes(index) ? current.filter(channel => channel !== index) : [...current, index], fileId);
                          }
                        }}
                      >
                        CH{index + 1}
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={t("独奏通道 {0}", [index + 1])}
                        aria-pressed={Boolean(
                          (sourceMix.soloChannels ?? 0) & (1 << index),
                        )}
                        onClick={() => toggleChannel(index, "soloChannels")}
                      >
                        S
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={t("静音通道 {0}", [index + 1])}
                        aria-pressed={Boolean(
                          (sourceMix.mutedChannels ?? 0) & (1 << index),
                        )}
                        onClick={() => toggleChannel(index, "mutedChannels")}
                      >
                        M
                      </Button>
                    </>}
                    <Button size="small" variant="ghost" className="channel-select-all" disabled={disabled || timingEditing}
                      aria-label={t(full ? "取消全选通道 {0}" : "全选通道 {0}", [index + 1])}
                      aria-pressed={full} onClick={() => toggleWholeTrack(index)}>
                      {t(full ? "取消全选" : "全选")}
                    </Button>
                    {audio.channels > 1 && <Dropdown showShortcuts={false} label={t("通道 {0} 操作", [index + 1])} icon={<ChevronDown size={14} />} disabled={disabled}
                      items={[
                        { label: t("音轨上移"), disabled: channelViews.order[0] === index, action: () => channelLayout.move(index, "up") },
                        { label: t("音轨下移"), disabled: channelViews.order.at(-1) === index, action: () => channelLayout.move(index, "down") },
                        { label: t("移动轨道到顶部"), disabled: channelViews.order[0] === index, action: () => channelLayout.move(index, "top") },
                        { label: t("移动轨道到底部"), disabled: channelViews.order.at(-1) === index, action: () => channelLayout.move(index, "bottom") },
                        { label: t("多视图"), separatorBefore: true, icon: <Rows2 size={16} />, checked: channelViews.modes[index] === "both", action: () => channelLayout.setMode(index, "both") },
                        { label: t("波形"), icon: <AudioWaveform size={16} />, checked: channelViews.modes[index] === "waveform", action: () => channelLayout.setMode(index, "waveform") },
                        { label: t("频谱"), icon: <ChartNoAxesColumn size={16} />, checked: channelViews.modes[index] === "spectrum", action: () => channelLayout.setMode(index, "spectrum") },
                      ]} />}
                  </div>
                );
              }}
            />
          ) : (
            <div className="plot-message feedback-text" data-tone={analysisError ? "error" : undefined} role="status">
              {!analysisError && <Spinner />}
              {analysisError ? t("未能加载视图") : t("正在分析当前视窗…")}
              {analysisError && (
                <Button
                  variant="outline"
                  size="small"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setRetry((v) => v + 1)}
                >
                  {t("重试分析")}
                </Button>
              )}
            </div>
          )}
          {analysis && analysisPending && (!needsSpectrum || spectrum) && (
            <div className="analysis-updating" role="status">
              <Spinner />
              {t("正在分析当前视窗…")}
            </div>
          )}
          {analysis && analysisError && (
            <div className="analysis-updating analysis-retry">
              <Button
                variant="outline"
                size="small"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setRetry((v) => v + 1)}
              >
                {t("重试分析")}
              </Button>
            </div>
          )}
          <div className="plot-overlays">
            <ReferenceOverlay lines={referenceState.lines} view={view} selection={currentSelection}
              unit={referenceSettings.unit} sampleRate={audio.sampleRate} armed={referenceState.armed} />
            {markers && (
              <MarkerOverlay
                markerIcon={markerIcon}
                markerStyle={markerStyle}
                before={showOffscreenAnnotations ? before : 0}
                after={showOffscreenAnnotations ? after : 0}
                countFormat={annotationCountFormat}
                countScope={annotationCountMode}
                markers={visibleMarkers.map((m) => ({
                  ...m,
                  ...(m.index === selected && (timingEditing || boundaryPreview) ? { row: { ...m.row, start_sec: String(currentSelection[0]), end_sec: String(currentSelection[1]) } } : {}),
                  label: templateBound ? labelFor(template, m.row) : "",
                }))}
                view={view}
                width={size.width}
                selected={activeAnnotation}
                editableSelection={templateBound && !!onTimingChange && !referenceState.armed}
                disabled={disabled || timingEditing}
                timeDisplay={timeDisplay}
                onSelect={onSelect}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            )}
            {!selecting && !referenceState.armed && (activeAnnotation !== null ? !!onTimingChange : selection[1] > selection[0]) && (
              <AnnotationBounds ref={nudgeBoundary}
                onReveal={time => setView(current => revealAnnotationView(current, [time, time], audio.duration))}
                key={activeAnnotation ?? "selection"} annotation={activeAnnotation !== null} stepMs={boundaryStepMs}
                stacked={(endX - startX) * size.width < 16 && currentSelection[0] >= view[0] && currentSelection[1] <= view[1]} range={currentSelection} view={view} duration={audio.duration}
                sampleRate={audio.sampleRate} minimumMs={activeAnnotation === null ? 0 : template.minimumDurationMs} disabled={disabled}
                onStart={() => transport.beginSelection()}
                onPreview={range => { setBoundaryPreview(range); updateSelectionPreview(range); }}
                onChange={range => activeAnnotation === null ? onSelection(range, channelSelectionRef.current) : onTimingChange?.(activeAnnotation, range)}
                onCancel={() => { if (activeAnnotation !== null) onCancelTiming?.(); }} />
            )}
            {timingActions && <SelectionActions range={currentSelection} view={view}>{timingActions(currentSelection)}</SelectionActions>}
            {showPlayhead && nextCursorX !== null && nextCursorX >= 0 && nextCursorX <= 1 && (
              <div className="playhead next-playhead" aria-label={t("下次播放起点")} style={{ left: timeStrokeLeft(nextCursorX) }} />
            )}
            {showPlayhead && cursorX >= 0 && cursorX <= 1 && (
              <div className="playhead" style={{ left: timeStrokeLeft(cursorX) }} />
            )}
          </div>
        </div>
      </div>
      <div className="timeline-pan">
        <Slider
          label={t("平移时间视窗")}
          min={0}
          max={Math.max(0, audio.duration - (view[1] - view[0]))}
          step={Math.max(0.001, audio.duration / 10000)}
          value={[view[0]]}
          onChange={(v) =>
            setView(
              constrainView(v[0], v[0] + view[1] - view[0], audio.duration),
            )
          }
          disabled={view[1] - view[0] >= audio.duration}
        />
      </div>
      <div
        className="transport"
        aria-label={
          spectrum
            ? t("FFT 窗口 {0} · 显示 {1}～{2} dBFS{3}", [
                spectrum.windowSize ?? spectrum.fftSize,
                -display.spectrumGain - display.dynamicRange,
                -display.spectrumGain,
                spectrum.sampledOverview || spectrum.resolutionLimited
                  ? t(" · 时间采样概览，放大查看细节")
                  : "",
              ])
            : native
              ? t("源音频只读 · 所选通道混音")
              : t("合成演示波形 · 无音频输出")
        }
      >
        <output className="time-code">{clockText(position)}</output>
        <div className="transport-group playback-buttons" role="group" aria-label={t("播放控制")}>
          <IconButton
            shortcutId="stop"
            label={t("停止试听")}
            disabled={disabled}
            onClick={() => void transport.stop()}
          >
            <Square size={15} className="transport-stop" />
          </IconButton>
          <IconButton
            shortcutId="play"
            label={
              starting ? t("正在启动播放…") : t("播放选区或从当前位置播放")
            }
            disabled={disabled || playing || starting}
            onClick={() => void play()}
          >
            {starting ? (
              <Spinner size={15} />
            ) : (
              <Play size={15} className="transport-play" />
            )}
          </IconButton>
          <IconButton
            label={t("暂停试听")}
            disabled={disabled || !playing}
            onClick={() => void transport.stop(false)}
          >
            <Pause size={15} className="transport-pause" />
          </IconButton>
          <IconButton
            label={t("循环试听")}
            aria-pressed={loop}
            onClick={() => setLoop((v) => !v)}
          >
            <Repeat2 size={15} />
          </IconButton>
        </div>
        <div className="transport-group" role="group" aria-label={t("边界精听")}>
          <IconButton label={t("试听选区起点")} shortcutId="auditionStart" disabled={disabled || selection[1] <= selection[0]} onClick={() => void transport.audition(selection, "start", Number(boundaryPadding), channelSelectionRef.current)}><ArrowLeftFromLine size={15} /></IconButton>
          <IconButton label={t("试听选区终点")} shortcutId="auditionEnd" disabled={disabled || selection[1] <= selection[0]} onClick={() => void transport.audition(selection, "end", Number(boundaryPadding), channelSelectionRef.current)}><ArrowRightFromLine size={15} /></IconButton>
          <Popover shortcutId="auditionSettings" open={auditionSettingsOpen} onOpenChange={setAuditionSettingsOpen} label={t("边界精听设置")} trigger={<Headphones size={15} />} className="boundary-audition">
            <p>{t("试听选区边界前后，不改变选区。循环使用工具栏的循环开关。")}</p>
            <label>{t("边界前后各")}<Select label={t("精听范围")} value={boundaryPadding} onChange={setBoundaryPadding} options={[
              { value: "0.1", label: "100 ms" }, { value: "0.25", label: "250 ms" },
              { value: "0.5", label: "500 ms" }, { value: "1", label: "1 s" },
            ]} /></label>
          </Popover>
        </div>
        <div className="transport-group" role="group" aria-label={t("播放定位")}>
          <IconButton
            label={t("回到文件起点")}
            disabled={disabled}
            onClick={() => seek(0)}
          >
            <SkipBack size={15} />
          </IconButton>
          <IconButton
            label={t("快退（视窗十分之一）")}
            disabled={disabled}
            onClick={() => seekRelative(-1)}
          >
            <Rewind size={15} />
          </IconButton>
          <IconButton
            label={t("快进（视窗十分之一）")}
            disabled={disabled}
            onClick={() => seekRelative(1)}
          >
            <FastForward size={15} />
          </IconButton>
          <IconButton
            label={t("跳到文件末尾")}
            disabled={disabled}
            onClick={() => seek(audio.duration)}
          >
            <SkipForward size={15} />
          </IconButton>
          <IconButton
            label={t("跳到选区起点")}
            onClick={() => seek(selection[0])}
          >
            <ArrowLeftToLine size={15} />
          </IconButton>
          <IconButton
            label={t("跳到选区终点")}
            onClick={() => seek(selection[1])}
          >
            <ArrowRightToLine size={15} />
          </IconButton>
        </div>
        <div className="transport-group" role="group" aria-label={t("画布缩放")}>
          <IconButton
            label={t("放大波形幅度")}
            disabled={amplitudeZoom >= 8 || !hasWaveform}
            onClick={() => setAmplitudeZoom((v) => Math.min(8, v * 2))}
          >
            <ArrowUpFromLine size={15} />
          </IconButton>
          <IconButton
            label={t("缩小波形幅度")}
            disabled={amplitudeZoom <= 0.25 || !hasWaveform}
            onClick={() => setAmplitudeZoom((v) => Math.max(0.25, v / 2))}
          >
            <ArrowDownToLine size={15} />
          </IconButton>
          <IconButton
            label={t("放大时间轴")}
            onClick={() => setView((v) => zoomView(v, 0.5, audio.duration))}
          >
            <ZoomIn size={15} />
          </IconButton>
          <IconButton
            label={t("缩小时间轴")}
            onClick={() => setView((v) => zoomView(v, 2, audio.duration))}
          >
            <ZoomOut size={15} />
          </IconButton>
          <IconButton
            label={t("显示全文件")}
            onClick={() => setView([0, audio.duration])}
          >
            <Maximize size={15} />
          </IconButton>
          <IconButton
            label={t("缩放到选区")}
            disabled={selection[1] <= selection[0]}
            onClick={() => setView(constrainView(...selection, audio.duration))}
          >
            <ScanSearch size={15} />
          </IconButton>
          <IconButton label={t("聚焦显示")} shortcutId="focusView" disabled={disabled} onClick={focusCurrentView}>
            <Focus size={15} />
          </IconButton>
          <IconButton
            label={t("重置画布布局")}
            shortcutId="resetCanvas"
            disabled={disabled}
            onClick={resetCanvas}
          >
            <RotateCcw size={15} />
          </IconButton>
        </div>
      </div>
      {(spectrum?.sampledOverview || spectrum?.resolutionLimited || visibleMarkers.length > 100) && (
        <div className="analysis-caption">
          {spectrum?.resolutionLimited
            ? t("频谱达到显示预算 · 可减小 FFT 或补零倍数以增加时间细节")
            : spectrum?.sampledOverview
            ? t("时间采样概览 · 放大查看频谱细节")
            : t("密集标注：最多绘制 100 条边界，选中项优先；其他标签见 +N")}
        </div>
      )}
    </div>
  );
});
