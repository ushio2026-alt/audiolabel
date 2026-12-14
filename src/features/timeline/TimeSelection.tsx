/** Center one CSS-pixel stroke on the time coordinate, including both viewport limits. */
export function timeStrokeLeft(fraction: number) {
  return `clamp(0px, calc(${fraction * 100}% - 0.5px), calc(100% - 1px))`;
}

export function TimeSelection({ start, end, inactive = false, ruler = false }: {
  start: number; end: number; inactive?: boolean; ruler?: boolean;
}) {
  return <>
    <i aria-hidden="true" className={`time-selection${inactive ? " inactive-selection" : ""}${ruler ? " ruler-selection" : ""}`}
      style={{ left: `${start * 100}%`, width: `${(end - start) * 100}%` }} />
    <i aria-hidden="true" className="time-boundary" data-inactive={inactive || undefined} style={{ left: timeStrokeLeft(start) }} />
    <i aria-hidden="true" className="time-boundary" data-inactive={inactive || undefined} style={{ left: timeStrokeLeft(end) }} />
  </>;
}
