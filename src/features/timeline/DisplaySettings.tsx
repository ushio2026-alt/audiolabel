import { useThemeColor } from "../../components/ui/use-theme-color";
import { useEffect, useState } from "react";
import { t } from "../../lib/i18n";
import { Settings as SettingsIcon, RotateCcw } from "lucide-react";
import {
  Popover,
  Select,
  Input,
  IconButton,
  Checkbox,
  Tabs,
} from "../../components/ui/controls";
import type { DisplaySettings as Settings } from "./display-model";
export function DisplaySettings({
  value,
  onChange,
  sampleRate,
  open,
  onOpenChange,
}: {
  value: Settings;
  onChange: (v: Settings) => void;
  sampleRate?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [tab, setTab] = useState("waveform");
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={t("绘制设置")}
      trigger={<SettingsIcon size={18} />}
    >
      <div className="drawing-settings">
        <Tabs
          label={t("绘制设置")}
          value={tab}
          onChange={setTab}
          items={[
            {
              value: "waveform",
              label: t("波形"),
              content: (
                <div className="drawing-settings-panel">
                  <label className="setting-label">
                    {t("幅度刻度")}
                    <Select
                      label={t("幅度刻度")}
                      value={value.amplitudeScale}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          amplitudeScale: v as Settings["amplitudeScale"],
                        })
                      }
                      options={[
                        { value: "linear", label: t("线性幅度") },
                        { value: "db", label: t("幅度 dBFS") },
                      ]}
                    />
                  </label>
                  <label className="setting-label">
                    {t("波形颜色")}
                    <Select
                      label={t("波形颜色")}
                      value={value.waveColor}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          waveColor: v as Settings["waveColor"],
                        })
                      }
                      options={[
                        ["green", t("绿色")],
                        ["cyan", t("青色")],
                        ["purple", t("紫色")],
                        ["amber", t("琥珀")],
                      ].map(([value, label]) => ({ value, label }))}
                    />
                  </label>
                  <CanvasSettings
                    label={t("波形")}
                    background={value.waveBackground}
                    grid={value.waveGrid}
                    gridColor={value.waveGridColor}
                    onBackground={(waveBackground) =>
                      onChange({ ...value, waveBackground })
                    }
                    onGrid={(waveGrid) => onChange({ ...value, waveGrid })}
                    onGridColor={(waveGridColor) =>
                      onChange({ ...value, waveGridColor })
                    }
                  />
                </div>
              ),
            },
            {
              value: "spectrum",
              label: t("频谱"),
              content: (
                <div className="drawing-settings-panel">
                  <label className="setting-label">
                    {t("频率刻度")}
                    <Select
                      label={t("频率刻度")}
                      value={value.frequencyScale}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          frequencyScale: v as Settings["frequencyScale"],
                        })
                      }
                      options={[
                        { value: "linear", label: t("线性频率") },
                        { value: "log", label: t("对数频率") },
                      ]}
                    />
                  </label>
                  <label className="setting-label">
                    {t("频谱色图")}
                    <Select
                      label={t("频谱色图")}
                      value={value.palette}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          palette: v as Settings["palette"],
                        })
                      }
                      options={[
                        { value: "fire", label: t("暖色") },
                        { value: "violet", label: t("紫色") },
                        { value: "gray", label: t("灰度") },
                        { value: "gray-reversed", label: t("反转灰度") },
                        { value: "roseus", label: t("玫瑰彩色（Roseus）") },
                      ]}
                    />
                  </label>
                  <label className="setting-label">
                    {t("动态范围")}
                    <Select
                      label={t("频谱动态范围")}
                      value={String(value.dynamicRange)}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          dynamicRange: Number(v) as Settings["dynamicRange"],
                        })
                      }
                      options={[60, 80, 100].map((v) => ({
                        value: String(v),
                        label: `${v} dB`,
                      }))}
                    />
                  </label>
                  <CanvasSettings
                    label={t("频谱")}
                    background={value.spectrumBackground}
                    grid={value.spectrumGrid}
                    gridColor={value.spectrumGridColor}
                    onBackground={(spectrumBackground) =>
                      onChange({ ...value, spectrumBackground })
                    }
                    onGrid={(spectrumGrid) =>
                      onChange({ ...value, spectrumGrid })
                    }
                    onGridColor={(spectrumGridColor) =>
                      onChange({ ...value, spectrumGridColor })
                    }
                  />
                  <p className="muted">
                    {t("频谱背景用于无信号区域；信号强度由色图表示。")}
                  </p>
                </div>
              ),
            },
            {
              value: "analysis",
              label: t("分析"),
              content: (
                <div className="drawing-settings-panel">
                  <label className="setting-label">
                    {t("FFT 窗口")}
                    <Select
                      label={t("FFT 窗口")}
                      value={String(value.fftSize)}
                      onChange={(v) =>
                        onChange({
                          ...value,
                          fftSize: Number(v) as Settings["fftSize"],
                        })
                      }
                      options={[1024, 2048, 4096, 8192].map((v) => ({
                        value: String(v),
                        label: `${v}${v === 4096 ? t("（默认）") : ""}`,
                      }))}
                    />
                  </label>
                  <p className="muted">
                    {t(
                      "Hann 窗 · 绝对 dBFS。较长窗口分辨相近频率，较短窗口保留瞬态细节。",
                    )}
                    {sampleRate
                      ? t("当前窗口 {0} ms，频率间隔 {1} Hz。", [
                          ((value.fftSize / sampleRate) * 1000).toFixed(1),
                          (sampleRate / value.fftSize).toFixed(2),
                        ])
                      : ""}
                    {t("设置用于当前工作会话。")}
                  </p>
                </div>
              ),
            },
          ]}
        />
      </div>
    </Popover>
  );
}

function CanvasSettings({
  label,
  background,
  grid,
  gridColor,
  onBackground,
  onGrid,
  onGridColor,
}: {
  label: string;
  background: string | null;
  grid: boolean;
  gridColor: string | null;
  onBackground: (v: string | null) => void;
  onGrid: (v: boolean) => void;
  onGridColor: (v: string | null) => void;
}) {
  return (
    <>
      <ColorSetting
        label={t("{0}背景颜色", [label])}
        shortLabel={t("画布背景")}
        value={background}
        token="--canvas"
        onChange={onBackground}
      />
      <Checkbox
        label={t("{0}网格线", [label])}
        checked={grid}
        onChange={onGrid}
      />
      <ColorSetting
        label={t("{0}网格颜色", [label])}
        shortLabel={t("网格颜色")}
        value={gridColor}
        token="--grid"
        onChange={onGridColor}
      />
    </>
  );
}
export function ColorSetting({
  label,
  shortLabel,
  value,
  token,
  onChange,
}: {
  label: string;
  shortLabel: string;
  value: string | null;
  token: string;
  onChange: (v: string | null) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const defaultColor = useThemeColor(token).slice(0, 7);
  return (
    <div className="setting-label">
      <span>{shortLabel}</span>
      <div className="color-setting">
        <Input
          type="color"
          aria-label={t("选择{0}", [label])}
          value={value ?? defaultColor}
          onInput={(e) => onChange(e.currentTarget.value)}
          onChange={(e) => onChange(e.target.value)}
        />
        <Input
          className="color-hex"
          aria-label={label}
          value={draft}
          placeholder={t("跟随主题")}
          maxLength={7}
          aria-invalid={draft !== "" && !/^#[0-9a-f]{6}$/i.test(draft)}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            if (next === "" || /^#[0-9a-f]{6}$/i.test(next))
              onChange(next || null);
          }}
          onBlur={() => {
            if (draft && !/^#[0-9a-f]{6}$/i.test(draft)) setDraft(value ?? "");
          }}
        />
        <IconButton
          label={t("恢复默认颜色：{0}", [label])}
          disabled={value === null}
          onClick={() => onChange(null)}
        >
          <RotateCcw size={14} />
        </IconButton>
      </div>
    </div>
  );
}
