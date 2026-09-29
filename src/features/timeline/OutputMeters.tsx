import { useEffect, useRef, useState } from "react";
import { t } from "../../lib/i18n";
import { meterFraction, meterTicks } from "./meter-scale";

/** One measured scale drives both labels and the guides inside each output meter. */
export function OutputMeters({
  height,
  levels,
  peaks,
  channels,
}: {
  height: number;
  levels: number[];
  peaks: number[];
  channels: number;
}) {
  const scale = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState({ height: 1, gap: 24 });
  useEffect(() => {
    const node = scale.current!;
    const observer = new ResizeObserver(([entry]) =>
      setGeometry({
        height: entry.contentRect.height,
        gap: Math.max(
          24,
          (parseFloat(getComputedStyle(node).lineHeight) || 14) + 8,
        ),
      }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const ticks = meterTicks(geometry.height, geometry.gap);
  return (
    <div
      className="level-gutter"
      style={{ height }}
      aria-label={t("实际输出电平 dBFS")}
    >
      <span>dBFS</span>
      <div className="level-scale" ref={scale}>
        {ticks.map((tick) => (
          <span
            key={tick.label}
            data-endpoint={
              tick.fraction === 0
                ? "top"
                : tick.fraction === 1
                  ? "bottom"
                  : undefined
            }
            style={{ top: `${tick.fraction * 100}%` }}
          >
            {tick.label}
          </span>
        ))}
        <div className="stereo-meters">
          {["L", "R"].map((label, i) => (
            <div key={label} className="channel-meter">
              <div
                className="meter-track"
                role="meter"
                aria-label={t("{0} 声道实际输出峰值", [label])}
                aria-valuemin={0}
                aria-valuemax={1}
                aria-valuenow={Math.min(1, Math.max(0, peaks[i] || 0))}
                aria-valuetext={
                  channels === 1 && i === 1
                    ? t("输出设备只有单声道")
                    : `${peaks[i] > 0 ? (20 * Math.log10(peaks[i])).toFixed(1) : "−∞"} dBFS`
                }
              >
                <i style={{ height: `${meterFraction(levels[i]) * 100}%` }} />
                {ticks
                  .filter((tick) => tick.fraction > 0 && tick.fraction < 1)
                  .map((tick) => (
                    <span
                      key={tick.label}
                      className="meter-guide"
                      style={{ top: `${tick.fraction * 100}%` }}
                    />
                  ))}
                {peaks[i] > 0 && (
                  <b style={{ bottom: `${meterFraction(peaks[i]) * 100}%` }} />
                )}
              </div>
              <small>{channels === 1 && i === 1 ? "—" : label}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
