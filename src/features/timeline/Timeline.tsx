import { ListeningSession } from "./listening-session";
import { ViewportAnalysis, overviewAnalysis } from "./viewport-analysis";
import { SelectionGesture } from "./selection-gesture";
import { updateSelectionPreview } from "./selection-preview";
import { t, useLocale } from "../../lib/i18n";
import { Spinner } from "../../components/ui/spinner";
import { useNotice } from "../notifications/notifications";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useImperativeHandle,
  type Ref,
} from "react";
import {
  Maximize,
  Play,
  Repeat2,
  Square,
  ZoomIn,
  ZoomOut,
  ScanSearch,
  Pause,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpFromLine,
  ArrowDownToLine,
  X,
  Clock3,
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
import { AudioCanvas, type ViewMode } from "./AudioCanvas";
import {
  constrainView,
  fractionAt,
  timeAt,
  timeTicks,
  amplitudeTicks,
  zoomView,
  type Range,
} from "./model";
import {
  formatTime,
  frequencyTicks,
  type DisplaySettings,
  type TimeDisplay,
} from "./display-model";
import { TransportSession } from "./transport-session";
import { updatePlaybackView } from "./playback-view";
export type TimelineHandle = {
  openTimeSettings: () => void;
  getPosition: () => number;
  toggleLoop: () => void;
  play: () => void;
  pause: () => void;
  stop: () => void;
  fit: () => void;
  zoomSelection: () => void;
  seek: (position: number) => void;
  seekRelative: (direction: number) => void;
  zoom: (factor: number) => void;
  zoomAmplitude: (factor: number) => void;
};
export const Timeline = memo(function Timeline({
  fileId,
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
  disabled,
  tool,
  snap,
  markers,
  onViewChange,
  initialView,
  onDelete,
  ref,
}: {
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
  onTimeDisplay: (v: TimeDisplay) => void;
  theme: string;
  tool: "select" | "pan";
  snap: boolean;
  markers: boolean;
  onViewChange: (range: Range) => void;
  onSelection: (range: Range) => void;
  onSelect: (index: number) => void;
  onEdit: (index: number) => void;
  disabled: boolean;
}) {
  useLocale();
  const [timeSettingsOpen, setTimeSettingsOpen] = useState(false);
  const timeFormat = timeDisplay.format;
  const clockText = (v: number) => formatTime(v, timeDisplay);
  const [tickStep, setTickStep] = useState("0");
  const [amplitudeZoom, setAmplitudeZoom] = useState(1);
  const [view, setView] = useState<Range>(initialView ?? [0, audio.duration]);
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
  const [analysisPending, setAnalysisPending] = useState(true);
  const [analysisError, setAnalysisError] = useState("");
  const [retry, setRetry] = useState(0);
  const [size, setSize] = useState({
    width: 600,
    height: 300,
    viewportHeight: 300,
  });
  const transport = useMemo(
    () => new TransportSession(client, fileId, audio.duration),
    [fileId, audio.duration],
  );
  const {
    position,
    playing,
    starting,
    meter,
    error: playError,
  } = useSyncExternalStore(transport.subscribe, transport.getSnapshot);
  const [loop, setLoop] = useState(false);
  transport.loop = loop;

  const { value: sourceMix } = useSyncExternalStore(
    listening.subscribe,
    listening.getSnapshot,
  );
  const [channelSelection, setChannelSelection] = useState<number[]>([]);
  const channelAnchor = useRef<number | undefined>(undefined);
  const previousChannels = useRef<number[]>([]);
  const channelSelectionRef = useRef(channelSelection);
  channelSelectionRef.current = channelSelection;
  const pointerChannel = (y: number) => {
    const bounds = plot.current!.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(
        audio.channels - 1,
        Math.floor(((y - bounds.top) / bounds.height) * audio.channels),
      ),
    );
  };
  const selectChannels = (first: number, last: number) => {
    const channels = Array.from(
      { length: Math.abs(last - first) + 1 },
      (_, i) => Math.min(first, last) + i,
    );
    if (
      channels.length === channelSelectionRef.current.length &&
      channels.every((v, i) => v === channelSelectionRef.current[i])
    )
      return;
    channelSelectionRef.current = channels;
    setChannelSelection(channels);
  };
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
  const selectionCommit = useRef(onSelection);
  selectionCommit.current = onSelection;
  const [selectionPreview, setSelectionPreview] = useState<Range | null>(null);
  const gesture = useMemo(
    () =>
      new SelectionGesture(
        (range) => {
          setSelectionPreview(range);
          updateSelectionPreview(range);
        },
        (range) => {
          transport.seek(range[0]);
          selectionCommit.current(range);
        },
      ),
    [transport],
  );
  useEffect(() => () => gesture.cancel(), [gesture]);
  useEffect(() => {
    updatePlaybackView({ position, playing, loop });
  }, [position, playing, loop]);
  useEffect(
    () => () => updatePlaybackView({ position: 0, playing: false }),
    [],
  );
  const analysisSession = useMemo(
    () => new ViewportAnalysis(client, fileId, audio),
    [fileId, audio],
  );
  useEffect(() => () => analysisSession.dispose(), [analysisSession]);
  useEffect(() => {
    const element = plot.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setSize({
        width: Math.max(1, element.clientWidth),
        height: Math.max(1, element.clientHeight),
        viewportHeight: element.parentElement?.clientHeight ?? 300,
      }),
    );
    observer.observe(element);
    if (element.parentElement) observer.observe(element.parentElement);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setAnalysisError("");
    setAnalysisPending(true);
    analysisSession.request(
      { view, spectral: mode !== "waveform", fftSize: display.fftSize },
      (result) => {
        setAnalysisPending(false);
        if (result instanceof Error) setAnalysisError(result.message);
        else setAnalysis(result);
      },
    );
    return () => analysisSession.cancel();
  }, [view, mode, display.fftSize, analysisSession, retry]);
  useEffect(() => {
    transport.activate();
    return () => transport.dispose();
  }, [transport]);
  useEffect(() => {
    transport.seek(selection[0]);
  }, [selection, transport]);
  useEffect(() => {
    if (disabled) {
      gesture.cancel();
      void transport.stop(false);
    }
  }, [disabled, transport, gesture]);
  const play = useCallback(() => {
    if (!disabled)
      void transport.toggle(selection, channelSelectionRef.current);
  }, [disabled, transport, selection]);
  const seek = useCallback((next: number) => transport.seek(next), [transport]);
  useImperativeHandle(
    ref,
    () => ({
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
      zoomSelection: () => setView(constrainView(...selection, audio.duration)),
      seek,
      seekRelative: (direction) =>
        seek(position + (direction * (view[1] - view[0])) / 10),
      zoom: (factor) => setView((v) => zoomView(v, factor, audio.duration)),
      zoomAmplitude: (factor) => {
        if (mode !== "spectrum")
          setAmplitudeZoom((v) => Math.max(0.25, Math.min(8, v * factor)));
      },
    }),
    [play, transport, selection, audio.duration, seek, position, view, mode],
  );
  const pointerTime = (x: number) => {
    const bounds = plot.current!.getBoundingClientRect();
    let time = timeAt((x - bounds.left) / bounds.width, view);
    if (snap) {
      const threshold = ((view[1] - view[0]) * 6) / bounds.width;
      let nearest = threshold;
      const rawTime = time;
      for (const row of rows)
        for (const edge of [Number(row.start_sec), Number(row.end_sec)]) {
          const distance = Math.abs(edge - rawTime);
          if (distance < nearest) {
            nearest = distance;
            time = edge;
          }
        }
    }
    return Math.round(time * audio.sampleRate) / audio.sampleRate;
  };
  const { visibleMarkers, shownMarkers } = useMemo(() => {
    const visibleMarkers = rows
      .map((row, index) => ({ row, index }))
      .filter(
        ({ row }) =>
          Number(row.end_sec) >= view[0] && Number(row.start_sec) <= view[1],
      );
    const laneEnds: number[] = [];
    const shownMarkers = visibleMarkers.slice(0, 100).map((marker) => {
      const left = Number(marker.row.start_sec),
        right = Number(marker.row.end_sec);
      let lane = laneEnds.findIndex((end) => end <= left);
      if (lane < 0) lane = Math.min(2, laneEnds.length);
      laneEnds[lane] = right;
      return { ...marker, lane };
    });
    return { visibleMarkers, shownMarkers };
  }, [rows, view]);
  const startX = Math.max(
      0,
      Math.min(1, fractionAt((selectionPreview ?? selection)[0], view)),
    ),
    endX = Math.max(
      0,
      Math.min(1, fractionAt((selectionPreview ?? selection)[1], view)),
    );
  const spectrum =
    analysis?.spectrum ?? analysis?.channelAnalyses?.[0]?.spectrum;
  const cursorX = fractionAt(selectionPreview?.[0] ?? position, view);
  return (
    <div className="timeline">
      {audio.channels > 1 && (
        <div className="channel-actions">
          <Button
            size="small"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              void transport.stop(false);
              channelSelectionRef.current = [];
              setChannelSelection([]);
            }}
          >
            {t("选择全部通道")}
          </Button>
          <span>
            {channelSelection.length
              ? channelSelection.map((i) => `CH${i + 1}`).join(", ")
              : t("全部通道")}
          </span>
          <span>{t("拖选跨通道；Shift 点击通道名扩展选择")}</span>
        </div>
      )}
      <Overview
        audio={audio}
        view={view}
        onChange={setView}
        selection={selection}
        position={position}
      />
      <div className="ruler-row">
        <div className="ruler-settings">
          <Popover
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
                    ...timeDisplay,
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
                    ...timeDisplay,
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
                value={tickStep}
                onChange={setTickStep}
                options={[
                  { value: "0", label: t("自动") },
                  ...[0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60].map((v) => ({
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
                    : position +
                      ((e.key === "ArrowLeft" ? -1 : 1) * (view[1] - view[0])) /
                        100,
              );
            }
          }}
        >
          {cursorX >= 0 && cursorX <= 1 && (
            <i
              className="ruler-playhead"
              style={{ left: `${cursorX * 100}%` }}
            />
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
        style={
          {
            "--tracks-height": `${audio.channels * (mode === "both" ? 192 : 112)}px`,
          } as React.CSSProperties
        }
      >
        <div
          className="level-gutter"
          style={
            audio.channels > 1 ? { height: size.viewportHeight } : undefined
          }
          aria-label={t("实际输出电平 dBFS")}
        >
          <span>dBFS</span>
          <div className="level-scale">
            {Array.from({ length: 11 }, (_, i) => -i * 6).map((n) => (
              <span key={n}>{n}</span>
            ))}
            <div className="stereo-meters">
              {["L", "R"].map((label, i) => (
                <div key={label} className="channel-meter">
                  <div
                    className="meter-track"
                    role="meter"
                    aria-label={t("{0} 声道实际输出峰值", [label])}
                    aria-valuemin={-60}
                    aria-valuemax={0}
                    aria-valuenow={Math.max(
                      -60,
                      20 * Math.log10(meter.peaks[i] || 1e-6),
                    )}
                    aria-valuetext={
                      meter.channels === 1 && i === 1
                        ? t("输出设备只有单声道")
                        : undefined
                    }
                  >
                    <i
                      style={{
                        height: `${Math.max(0, 1 + (20 * Math.log10(meter.levels[i] || 1e-6)) / 60) * 100}%`,
                      }}
                    />
                    <b
                      style={{
                        bottom: `${Math.max(0, 1 + (20 * Math.log10(meter.peaks[i] || 1e-6)) / 60) * 100}%`,
                      }}
                    />
                  </div>
                  <small>{meter.channels === 1 && i === 1 ? "—" : label}</small>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div
          className="plot"
          data-tool={tool}
          ref={plot}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            if (tool === "pan") {
              panAnchor.current = { x: e.clientX, view };
              return;
            }
            void transport.stop(false);
            previousChannels.current = channelSelectionRef.current;
            channelAnchor.current = pointerChannel(e.clientY);
            selectChannels(channelAnchor.current, channelAnchor.current);
            gesture.begin(pointerTime(e.clientX));
          }}
          onPointerMove={(e) => {
            if (disabled) return;
            if (panAnchor.current) {
              const { x, view: initial } = panAnchor.current;
              const delta =
                ((x - e.clientX) / e.currentTarget.clientWidth) *
                (initial[1] - initial[0]);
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
              gesture.move(pointerTime(e.clientX));
            }
          }}
          onPointerUp={(e) => {
            if (channelAnchor.current !== undefined)
              selectChannels(channelAnchor.current, pointerChannel(e.clientY));
            gesture.finish(pointerTime(e.clientX));
            channelAnchor.current = undefined;
            panAnchor.current = undefined;
          }}
          onPointerCancel={() => {
            gesture.cancel();
            if (channelAnchor.current !== undefined) {
              channelSelectionRef.current = previousChannels.current;
              setChannelSelection(previousChannels.current);
            }
            channelAnchor.current = undefined;
            panAnchor.current = undefined;
          }}
          onLostPointerCapture={() => {
            gesture.cancel();
            if (channelAnchor.current !== undefined) {
              channelSelectionRef.current = previousChannels.current;
              setChannelSelection(previousChannels.current);
            }
            channelAnchor.current = undefined;
            panAnchor.current = undefined;
          }}
        >
          {analysis ? (
            (analysis.channelAnalyses?.length
              ? analysis.channelAnalyses
              : [analysis]
            ).map((track, index, tracks) => (
              <div
                key={index}
                className="channel-lane"
                style={{ height: `${100 / tracks.length}%` }}
              >
                <AudioCanvas
                  analysis={track}
                  mode={mode}
                  theme={theme}
                  ticks={ticks}
                  amplitudeZoom={amplitudeZoom}
                  view={view}
                  sampleRate={audio.sampleRate}
                  display={display}
                  width={size.width}
                  height={size.height / (analysis.channelAnalyses?.length || 1)}
                  rasterMaxHeight={Math.max(
                    64,
                    Math.floor(1024 / audio.channels),
                  )}
                  channelLabel={
                    audio.channels > 1 ? `CH${index + 1}` : undefined
                  }
                />
                {audio.channels > 1 && (
                  <div
                    className="channel-label"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={disabled}
                      aria-label={t("选择通道 {0}", [index + 1])}
                      aria-pressed={
                        channelSelection.length === 0 ||
                        channelSelection.includes(index)
                      }
                      onClick={(e) => {
                        void transport.stop(false);
                        selectChannels(
                          e.shiftKey && channelSelection.length
                            ? channelSelection[0]
                            : index,
                          index,
                        );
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
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="plot-message" role="status">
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
          {analysis && analysisPending && (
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
          {endX > startX && (
            <div
              className="time-selection"
              style={{
                top: channelSelection.length
                  ? `${(Math.min(...channelSelection) / audio.channels) * 100}%`
                  : 0,
                height: channelSelection.length
                  ? `${(channelSelection.length / audio.channels) * 100}%`
                  : "100%",
                bottom: "auto",
                left: `${startX * 100}%`,
                width: `${(endX - startX) * 100}%`,
              }}
            />
          )}
          {markers &&
            shownMarkers.map(({ row, index, lane }) => {
              const left = Math.max(0, fractionAt(Number(row.start_sec), view)),
                right = Math.min(1, fractionAt(Number(row.end_sec), view));
              return (
                <div
                  key={index}
                  className={`range-marker ${selected === index ? "selected" : ""}`}
                  style={
                    {
                      "--marker": `var(--annotation-${(index % 6) + 1})`,
                      left: `${left * 100}%`,
                      width: `${Math.max(0, right - left) * 100}%`,
                    } as React.CSSProperties
                  }
                >
                  <div className="marker-chip" style={{ top: 12 + lane * 30 }}>
                    <Button
                      size="small"
                      variant="ghost"
                      className="marker-label"
                      disabled={disabled}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onSelect(index)}
                      onDoubleClick={() => onEdit(index)}
                      aria-label={t("选择标注 {0}", [index + 1])}
                    >
                      {row.wake_word || t("标注")}
                    </Button>
                    {(right - left) * size.width > 70 && (
                      <IconButton
                        className="marker-remove"
                        label={t("删除标注 {0}", [index + 1])}
                        disabled={disabled}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => onDelete(index)}
                      >
                        <X size={12} />
                      </IconButton>
                    )}
                  </div>
                </div>
              );
            })}
          {cursorX >= 0 && cursorX <= 1 && (
            <div className="playhead" style={{ left: `${cursorX * 100}%` }} />
          )}
        </div>
        <div
          className="amplitude-axis"
          aria-label={
            mode === "waveform"
              ? display.amplitudeScale === "linear"
                ? t("线性幅度")
                : t("幅度 dBFS")
              : t("频率 Hz")
          }
        >
          {Array.from({ length: audio.channels }, (_, index) => (
            <div key={index} style={{ height: `${100 / audio.channels}%` }}>
              {mode !== "spectrum" && (
                <div
                  className="axis-part"
                  style={{ height: mode === "both" ? "50%" : "100%" }}
                >
                  {amplitudeTicks(
                    amplitudeZoom,
                    mode === "both"
                      ? size.height / audio.channels / 2
                      : size.height / audio.channels,
                    display.amplitudeScale,
                  ).map((t) => (
                    <span
                      key={t.fraction}
                      style={{ top: `${t.fraction * 100}%` }}
                    >
                      {t.label}
                    </span>
                  ))}
                </div>
              )}
              {mode !== "waveform" && (
                <div
                  className="axis-part"
                  style={{ height: mode === "both" ? "50%" : "100%" }}
                >
                  {frequencyTicks(
                    audio.sampleRate / 2,
                    display.frequencyScale,
                  ).map((t) => (
                    <span
                      key={t.value}
                      style={{
                        top: `${t.fraction * 100}%`,
                        transform:
                          t.fraction === 0
                            ? "none"
                            : t.fraction === 1
                              ? "translateY(-100%)"
                              : undefined,
                      }}
                    >
                      {t.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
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
            ? t("FFT {0} · 显示 −{1}～0 dBFS{2}", [
                spectrum.fftSize,
                display.dynamicRange,
                spectrum.sampledOverview
                  ? t(" · 时间采样概览，放大查看细节")
                  : "",
              ])
            : native
              ? t("源音频只读 · 所选通道混音")
              : t("合成演示波形 · 无音频输出")
        }
      >
        <output className="time-code">{clockText(position)}</output>
        <div className="transport-group playback-buttons">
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
        </div>
        <div className="transport-group">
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
            onClick={() => seek(position - (view[1] - view[0]) / 10)}
          >
            <Rewind size={15} />
          </IconButton>
          <IconButton
            label={t("快进（视窗十分之一）")}
            disabled={disabled}
            onClick={() => seek(position + (view[1] - view[0]) / 10)}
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
            label={t("循环试听")}
            aria-pressed={loop}
            onClick={() => setLoop((v) => !v)}
          >
            <Repeat2 size={15} />
          </IconButton>
        </div>
        <div className="transport-group">
          <IconButton
            label={t("放大波形幅度")}
            disabled={amplitudeZoom >= 8 || mode === "spectrum"}
            onClick={() => setAmplitudeZoom((v) => Math.min(8, v * 2))}
          >
            <ArrowUpFromLine size={15} />
          </IconButton>
          <IconButton
            label={t("缩小波形幅度")}
            disabled={amplitudeZoom <= 0.25 || mode === "spectrum"}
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
      </div>
      {(spectrum?.sampledOverview || visibleMarkers.length > 100) && (
        <div className="analysis-caption">
          {spectrum?.sampledOverview
            ? t("时间采样概览 · 放大查看频谱细节")
            : t("密集标注：画布显示前 100 条，完整记录见表格")}
        </div>
      )}
    </div>
  );
});
