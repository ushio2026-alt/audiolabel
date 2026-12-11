import { ChartNoAxesCombined } from "lucide-react";
import { useEffect, useState } from "react";
import { Popover, Select } from "../../components/ui/controls";
import { Button } from "../../components/ui/button";
import { client, errorText } from "../../lib/desktop";
import type { RmsMeasurement } from "../../lib/contracts";
import { t } from "../../lib/i18n";
import type { Range } from "./model";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; generation?: number; selection: Range; channels: number[]; channelCount: number };

export function RmsControl({ generation, selection, channels, channelCount, open, onOpenChange }: Props) {
  const [unit, setUnit] = useState("dBFS");
  const [start, end] = selection;
  return <Popover label={t("分析工具")} trigger={<ChartNoAxesCombined size={17} />} open={open} onOpenChange={onOpenChange} className="rms-panel">
    <strong>{t("测量 RMS")}</strong>
    <label className="rms-unit">{t("RMS 显示单位")}<Select label={t("RMS 显示单位")} value={unit} onChange={setUnit}
      options={["dBFS", "dB"].map(value => ({ value, label: value }))} /></label>
    {end <= start ? <p>{t("请先框选要测量的时间范围。")}</p>
      : !channels.length ? <p>{t("请至少选择一个通道。")}</p>
      : generation === undefined ? <p>{t("音频尚未加载")}</p>
      : open && <RmsResult key={`${generation}|${start}|${end}|${channels.join(",")}`}
          unit={unit} generation={generation} start={start} end={end} channels={channels} channelCount={channelCount} />}
  </Popover>;
}

function RmsResult({ generation, start, end, channels, channelCount, unit }: {
  unit: string;
  generation: number; start: number; end: number; channels: number[]; channelCount: number;
}) {
  const [result, setResult] = useState<RmsMeasurement>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void client.measureRms(generation, [start, end], channels, controller.signal).then(
      value => { if (!controller.signal.aborted) setResult(value); },
      err => { if (!controller.signal.aborted) setError(errorText(err)); },
    );
    return () => controller.abort();
  }, [generation, start, end, channels, attempt]);
  if (error) return <><p role="alert">{t(error)}</p>
    <Button size="small" variant="outline" onClick={() => { setError(""); setAttempt(a => a + 1); }}>{t("重试")}</Button></>;
  if (!result) return <p role="status">{t("测量中…")}</p>;
  const db = (rms: number) => `${rms === 0 ? "−∞" : (20 * Math.log10(rms)).toFixed(2)} ${unit}`;
  return <>
    <p className="muted">{t("{0}–{1} 秒 · {2} 帧", [start.toFixed(3), end.toFixed(3), result.frames])}</p>
    <dl>{channels.map((channel, i) => <div key={channel}>
      <dt>{channelCount === 1 ? t("单声道") : `CH${channel + 1}`}</dt><dd>{db(result.levels[i])}</dd>
    </div>)}
      {channels.length > 1 && <div className="rms-combined"><dt>{t("所选通道综合")}</dt><dd>{db(result.combined)}</dd></div>}
    </dl>
  </>;
}
