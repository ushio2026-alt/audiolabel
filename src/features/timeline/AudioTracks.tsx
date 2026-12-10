import {
  memo,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AudioDivider } from "./AudioDivider";
import { observeSettledSize } from "../../components/ui/panel-motion";
import type { Analysis } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import { AudioCanvas, type ViewMode } from "./AudioCanvas";
import { amplitudeTicks, type Range, type TimeTick } from "./model";
import { frequencyTicks, type DisplaySettings } from "./display-model";

type Shared = {
  theme: string;
  ticks: TimeTick[];
  amplitudeZoom: number;
  view: Range;
  sampleRate: number;
  display: DisplaySettings;
  rasterMaxHeight: number;
  rasterCacheBytes?: number;
};
/** One measured surface owns the coordinates used by both pixels and DOM labels. */
const AudioPane = memo(function AudioPane({
  analysis,
  mode,
  channelLabel,
  error = false,
  height,
  ...shared
}: Shared & {
  analysis: Analysis;
  mode: Exclude<ViewMode, "both">;
  channelLabel?: string;
  error?: boolean;
  height: number;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, gap: 24 });
  useLayoutEffect(() => {
    const element = surface.current!;
    const measure = (width: number, height: number) => {
      const line =
        parseFloat(getComputedStyle(element.nextElementSibling!).lineHeight) ||
        14;
      const next = {
        width: Math.max(0, width),
        height: Math.max(0, height),
        gap: Math.max(24, line + 8),
      };
      setSize(previous => previous.width === next.width && previous.height === next.height && previous.gap === next.gap ? previous : next);
    };
    return observeSettledSize([element], () => {
      const bounds = element.getBoundingClientRect();
      measure(bounds.width, bounds.height);
    });
  }, [height]);
  const yTicks = useMemo(
    () =>
      mode === "waveform"
        ? amplitudeTicks(
            shared.amplitudeZoom,
            size.height,
            shared.display.amplitudeScale,
            size.gap,
          )
        : frequencyTicks(
            shared.sampleRate / 2,
            shared.display.frequencyScale,
            size.height,
            size.gap,
            shared.display.minFrequency,
            shared.display.maxFrequency,
          ),
    [
      mode,
      shared.amplitudeZoom,
      shared.sampleRate,
      shared.display.amplitudeScale,
      shared.display.frequencyScale,
      shared.display.minFrequency,
      shared.display.maxFrequency,
      size.height,
      size.gap,
    ],
  );
  const label =
    mode === "waveform"
      ? shared.display.amplitudeScale === "linear"
        ? t("线性幅度")
        : t("幅度 dBFS")
      : t("频率 Hz");
  return (
    <div
      className="audio-pane"
      data-view={mode}
      style={{
        background:
          mode === "waveform"
            ? (shared.display.waveBackground ?? "var(--wave-background)")
            : (shared.display.spectrumBackground ??
              "var(--spectrum-background)"),
      }}
    >
      <div className="audio-pane-surface" ref={surface}>
        {size.width > 0 && size.height > 0 && <AudioCanvas
          {...shared}
          analysis={analysis}
          mode={mode}
          channelLabel={channelLabel}
          width={size.width}
          height={size.height}
          yTicks={yTicks}
        />}
        {mode === "spectrum" && <div className="spectrum-placeholder feedback-text" data-tone={error ? "warning" : undefined} role="status">
          {error ? t("频谱暂不可用") : t("频谱准备中…")}
        </div>}
      </div>
      <div
        className="amplitude-axis"
        aria-label={`${channelLabel ? `${channelLabel} ` : ""}${label}`}
      >
        <div className="axis-part">
          {yTicks.map((tick) => (
            <span
              key={tick.fraction}
              data-fraction={tick.fraction}
              style={{ top: `${tick.fraction * 100}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
});

export const AudioTracks = memo(function AudioTracks({
  analysis,
  channels,
  mode: defaultMode,
  channelOrder,
  channelModes,
  selectedChannels,
  indicateInactive = true,
  selection,
  controls,
  viewportHeight,
  onHeightChange,
  analysisError = false,
  ...shared
}: Omit<Shared, "rasterMaxHeight"> & {
  analysis: Analysis;
  channels: number;
  mode: ViewMode;
  channelOrder?: number[];
  channelModes?: ViewMode[];
  selectedChannels: number[];
  indicateInactive?: boolean;
  selection: Range;
  controls: (index: number) => ReactNode;
  viewportHeight: number;
  onHeightChange: (height: number | undefined) => void;
  analysisError?: boolean;
}) {
  const id = useId();
  const [layouts, setLayouts] = useState<Partial<Record<ViewMode, number[]>>>(
    {},
  );
  const [splits, setSplits] = useState<Record<number, number>>({});
  const tracks = analysis.channelAnalyses?.length
    ? analysis.channelAnalyses
    : [analysis];
  const modes = tracks.map((_, index) => channelModes?.[index] ?? defaultMode);
  const defaults = modes.map(mode => Math.min(2048, Math.max(mode === "both" ? 192 : 112, viewportHeight / tracks.length)));
  // Heights and splits belong to source channels, even when their visual order changes.
  const heights = modes.map((mode, index) => layouts[mode]?.[index] ?? defaults[index]);
  const manualHeight = modes.some((mode, index) => layouts[mode]?.[index] !== undefined)
    ? heights.reduce((sum, value) => sum + value, 0) : undefined;
  const order = (channelOrder ?? tracks.map((_, index) => index)).filter(index => index < tracks.length);
  useLayoutEffect(
    () => onHeightChange(manualHeight),
    [manualHeight, onHeightChange],
  );
  return (
    <div className="audio-tracks">
      {order.map(index => {
        const track = tracks[index];
        const mode = modes[index];
        const minHeight = mode === "both" ? 144 : 72;
        const defaultHeight = defaults[index];
        const height = heights[index];
        const waveHeight = Math.max(
          64,
          Math.min(height - 64, height * (splits[index] ?? 0.5)),
        );
        const channelId = `${id}-channel-${index}`;
        const waveId = `${id}-waveform-${index}`;
        return (
          <div
            key={index}
            id={channelId}
            className="channel-lane"
            data-audio-channel={index}
            style={{ height }}
          >
            <div className="audio-channel-views">
              {mode !== "spectrum" && (
                <div
                  id={waveId}
                  style={{ height: mode === "both" ? waveHeight : height }}
                >
                  <AudioPane
                    {...shared}
                    analysis={track}
                    mode="waveform"
                    height={mode === "both" ? waveHeight : height}
                    rasterMaxHeight={64}
                    channelLabel={channels > 1 ? `CH${index + 1}` : undefined}
                  />
                </div>
              )}
              {mode === "both" && (
                <div
                  className="audio-divider-anchor"
                  style={{ top: waveHeight }}
                >
                  <AudioDivider
                    label={
                      channels > 1
                        ? t("调整通道 {0} 波形与频谱的高度", [index + 1])
                        : t("调整波形与频谱的高度")
                    }
                    controls={waveId}
                    value={waveHeight}
                    min={64}
                    max={height - 64}
                    resetValue={height / 2}
                    onChange={(next) =>
                      setSplits((previous) => ({
                        ...previous,
                        [index]: next / height,
                      }))
                    }
                  />
                </div>
              )}
              {mode !== "waveform" && (
                <div
                  style={{
                    height: mode === "both" ? height - waveHeight : height,
                  }}
                >
                  <AudioPane
                    {...shared}
                    analysis={track}
                    mode="spectrum"
                    height={mode === "both" ? height - waveHeight : height}
                    error={analysisError}
                    rasterCacheBytes={64 * 1024 * 1024 / channels}
                    rasterMaxHeight={Math.max(64, Math.min(2048, Math.floor(32 * 1024 * 1024 / (channels * (track.spectrum?.columns ?? 4096) * 4))))}
                    channelLabel={channels > 1 ? `CH${index + 1}` : undefined}
                  />
                </div>
              )}
            </div>
            {selection[1] > selection[0] &&
              selectedChannels.length > 0 && (indicateInactive || selectedChannels.includes(index)) && (
                <div className="track-selection-layer">
                  <div
                    className={selectedChannels.includes(index) ? "time-selection" : "time-selection inactive-selection"}
                    style={{
                      left: `${selection[0] * 100}%`,
                      width: `${(selection[1] - selection[0]) * 100}%`,
                    }}
                  />
                </div>
              )}
            {controls(index)}
            <div className="audio-divider-anchor" style={{ top: height - 1 }}>
              <AudioDivider
                channel
                label={t("调整通道 {0} 的高度", [index + 1])}
                controls={channelId}
                value={height}
                min={minHeight}
                max={2048}
                resetValue={defaultHeight}
                onChange={(next) =>
                  setLayouts(previous => {
                    const updated = { ...previous };
                    modes.forEach((view, i) => {
                      updated[view] = [...(updated[view] ?? [])];
                      updated[view]![i] = i === index ? next : heights[i];
                    });
                    return updated;
                  })
                }
              />
            </div>
          </div>
        );
      })}
    </div>
  );
});

/** Hit testing follows actual resized lanes, including when the stack is scrolled. */
export function channelAtPosition(
  y: number,
  bounds: { top: number; bottom: number }[],
) {
  const found = bounds.findIndex((bound) => y < bound.bottom);
  return Math.max(0, found < 0 ? bounds.length - 1 : found);
}
