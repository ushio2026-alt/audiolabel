import { useShortcut } from "../shortcuts/ShortcutContext";
import { ShortcutKeys } from "../../components/ui/kbd";
import type { ActionId } from "../shortcuts/actions";
import { AudioSettings, type AudioSettingsHandle } from "./AudioSettings";
import { t } from "../../lib/i18n";
import { Spinner } from "../../components/ui/spinner";
import { useNotice } from "../notifications/notifications";
import {
  useRef,
  useEffect,
  useState,
  useSyncExternalStore,
  useImperativeHandle,
  type Ref,
} from "react";
import { Gauge, Volume2, VolumeX, AudioLines } from "lucide-react";
import {
  IconButton,
  Popover,
  Select,
  Slider,
  Tooltip,
} from "../../components/ui/controls";
import { useSelectionPreview, useSelectionPreviewActive } from "./selection-preview";
import { ListeningSession, maxGainDb } from "./listening-session";
import { Switch } from "../../components/ui/switch";
import type { Opened, PlaybackMix } from "../../lib/contracts";
export type MonitoringHandle = {
  toggleMute: () => void;
  openSpeed: () => void;
  openGain: () => void;
  openAudio: () => void;
  rescanDevices: () => void;
};
export function MonitoringControls({
  ref,
  session,
  fileLevel, selection,
}: {
  ref?: Ref<MonitoringHandle>;
  session: ListeningSession;
  fileLevel?: Opened["fileLevel"];
  selection: [number, number];
}) {
  const audioSettings = useRef<AudioSettingsHandle>(null);
  const [gainOpen, setGainOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const { value, error, pending, playbackRange } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  // A closed panel only needs the start and end of a gesture, not each frame.
  const dragging = useSelectionPreviewActive();
  const preview = useSelectionPreview(gainOpen && !playbackRange);
  const [start, end] = playbackRange ?? preview ?? selection;
  const generation = fileLevel?.generation ?? 0;
  useEffect(() => {
    // Transport applies an unfinished range on demand. Restore the committed
    // selection on cancellation, without configuring the device per frame.
    if (!playbackRange && !dragging && value.selectionOnly) session.syncSelection(generation, [start, end]);
  }, [session, value.selectionOnly, generation, start, end, dragging, playbackRange]);
  const measured = useSelectionPeak(session, fileLevel?.generation, start, end, gainOpen || (!!value.selectionOnly && !dragging));
  const peak = value.selectionOnly ? measured.peak : fileLevel?.peak;
  const headroom = peak && peak > 0 ? -20 * Math.log10(peak) : undefined;
  const applied = headroom === undefined ? undefined : value.fullScale ? headroom
    : value.protectClipping ? Math.min(headroom, value.gainDb) : value.gainDb;
  useNotice(error, "error", "monitor-error");
  const update = (patch: Partial<PlaybackMix>) => session.update(patch);
  useImperativeHandle(ref, () => ({
    toggleMute: () => update({ muted: !value.muted }),
    openSpeed: () => setSpeedOpen(true),
    openGain: () => setGainOpen(true),
    openAudio: () => audioSettings.current?.open(),
    rescanDevices: () => audioSettings.current?.rescan(),
  }));
  return (
    <div
      className="monitoring-controls"
      role="group"
      aria-label={t("监听控制")}
      aria-busy={pending}
    >
      <IconButton
        label={t("静音")}
        aria-pressed={value.muted}
        onClick={() => update({ muted: !value.muted })}
      >
        {value.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
      </IconButton>
      <AudioSettings ref={audioSettings} />
      <Popover
        label={t("播放速度")}
        className="playback-speed-settings"
        open={speedOpen}
        onOpenChange={setSpeedOpen}
        trigger={
          <>
            <Gauge size={18} />
            <span>{value.speed}×</span>
          </>
        }
      >
        <Select
          label={t("播放速度")}
          value={String(value.speed)}
          onChange={(speed) => update({ speed: Number(speed) })}
          options={[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => ({
            value: String(v),
            label: `${v}×`,
          }))}
        />
        <p className="muted">{t("改变速度同时改变音高。")}</p>
      </Popover>
      <div className="monitor-parameter monitor-gain-parameter">
        <Popover label={t("输出增益设置")} className="monitor-gain-settings" open={gainOpen} onOpenChange={setGainOpen} trigger={<Volume2 size={15} />}>
          <label>{t("增益作用范围")}
            <Select label={t("增益作用范围")} value={value.selectionOnly ? "selection" : "file"}
              options={[{ value: "file", label: t("全文件") }, { value: "selection", label: t("当前选区") }]}
              onChange={scope => update({ selectionOnly: scope === "selection", selectionGeneration: generation, selection: [start, end] })} />
          </label>
          {value.selectionOnly && end <= start && <p className="muted">{t("请先框选应用增益的时间范围。")}</p>}
          <Switch showLabel className="monitor-switch" label={t("满幅播放")} checked={!!value.fullScale} onChange={fullScale => update({ fullScale })} />
          <Switch showLabel className="monitor-switch" label={t("截幅时回退至满幅")} checked={!!value.protectClipping} onChange={protectClipping => update({ protectClipping })} />
          <div className="monitor-gain-levels">
            <p>{t("文件峰值余量")} <b>{formatHeadroom(fileLevel?.peak, t("未知"), t("静音文件"))}</b></p>
            <p>{t("选区峰值余量")} <b>{formatHeadroom(measured.peak, measured.label, t("静音选区"))}</b></p>
            <p>{t("范围内实际增益")} <b>{applied === undefined ? "—" : formatDb(applied)}</b></p>
          </div>
        </Popover>
        <Knob
          shortcuts={["gainDown", "gainUp"]}
          label={t("输出增益")}
          valueText={`${value.gainDb > 0 ? "+" : ""}${value.gainDb} dB`}
          value={value.gainDb}
          min={-36}
          max={maxGainDb}
          step={1}
          onChange={(gainDb) => update({ gainDb, fullScale: false })}
        />
        <output className="gain-readout" onDoubleClick={() => update({ gainDb: 0, fullScale: false })}>
          {value.gainDb > 0 ? "+" : ""}
          {value.gainDb} dB
        </output>
      </div>
      <div className="monitor-parameter">
        <AudioLines size={13} />
        <Knob
          shortcuts={["panLeft", "panRight"]}
          label={t("输出声像")}
          valueText={
            Math.abs(value.pan) < 0.01
              ? "C"
              : `${value.pan < 0 ? "L" : "R"}${Math.round(Math.abs(value.pan) * 100)}`
          }
          value={value.pan}
          min={-1}
          max={1}
          step={0.05}
          onChange={(pan) => update({ pan })}
        />
        <output className="pan-readout" onDoubleClick={() => update({ pan: 0 })}>
          {Math.abs(value.pan) < 0.01
            ? "C"
            : `${value.pan < 0 ? "L" : "R"}${Math.round(Math.abs(value.pan) * 100)}`}
        </output>
      </div>
      <span className="monitor-pending" aria-live="polite">
        {pending && <PendingIndicator />}
      </span>
    </div>
  );
}
function formatDb(value: number) {
  return `${Number(value.toFixed(1)).toFixed(1)} dB`;
}
function formatHeadroom(peak: number | null | undefined, unavailable: string, silent: string) {
  return peak == null ? unavailable : peak === 0 ? silent : formatDb(-20 * Math.log10(peak));
}
function useSelectionPeak(session: ListeningSession, generation: number | undefined, start: number, end: number, enabled: boolean) {
  const [reading, setReading] = useState<{
    generation: number; start: number; end: number; peak?: number | null; failed?: boolean;
  }>();
  useEffect(() => {
    if (!enabled || generation === undefined || end <= start) return;
    let active = true;
    const timer = setTimeout(() => {
      void session.measurePeak(generation, [start, end]).then(
        peak => { if (active) setReading({ generation, start, end, peak }); },
        () => { if (active) setReading({ generation, start, end, failed: true }); },
      );
    }, 40);
    return () => { active = false; clearTimeout(timer); };
  }, [session, enabled, generation, start, end]);
  if (generation === undefined || end <= start) return { label: t("未框选") };
  if (!reading || reading.generation !== generation || reading.start !== start || reading.end !== end)
    return { label: t("测量中…") };
  return { peak: reading.peak, label: t(reading.failed ? "测量失败" : "无采样帧") };
}
/** Delay only the decoration; synchronization itself is already running. */
function PendingIndicator() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <Spinner /> : null;
}
function Knob({
  shortcuts,
  label,
  valueText,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  valueText: string;
  shortcuts: [ActionId, ActionId];
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <Tooltip
      content={
        <>
          {label} {valueText} · {t("双击归零")}{" "}
          <ShortcutKeys binding={useShortcut(shortcuts[0])} />
          <ShortcutKeys binding={useShortcut(shortcuts[1])} />
        </>
      }
    >
      <div
        className="knob"
        onDoubleClick={() => onChange(0)}
        style={
          {
            "--knob-angle": `${-135 + ((value - min) / (max - min)) * 270}deg`,
          } as React.CSSProperties
        }
      >
        <i />
        <Slider
          label={label}
          value={[value]}
          min={min}
          max={max}
          step={step}
          onChange={(v) => onChange(v[0])}
        />
      </div>
    </Tooltip>
  );
}
