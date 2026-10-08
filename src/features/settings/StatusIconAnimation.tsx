import { useEffect, useMemo, useRef, useState } from "react";
import { useMotionPlayback } from "../../components/ui/use-motion-playback";
import { t } from "../../lib/i18n";
import type { IconFit } from "../workbench/FileStatusIcon";
import { exportPoster, type IconMedia } from "./status-icon-media";

export function StatusIconAnimation({ media, fit }: { media: IconMedia; fit: IconFit }) {
  const host = useRef<HTMLDivElement>(null);
  const playing = useMotionPlayback(host, true);
  const [failed, setFailed] = useState(false);
  const poster = useMemo(() => exportPoster(media, fit), [media, fit]);
  useEffect(() => setFailed(false), [media]);
  return <>
    <div ref={host} className="status-icon-animation">
      {playing && !failed ? media.file.name.toLowerCase().endsWith(".webm")
        ? <video src={media.url} muted autoPlay loop playsInline style={{ objectFit: fit }} onError={() => setFailed(true)} />
        : <img src={media.url} alt={t("动态图预览")} style={{ objectFit: fit }} onError={() => setFailed(true)} />
        : <img src={poster} alt={t("动态图预览")} />}
    </div>
    {failed && <p role="alert" className="template-error">{t("无法解码文件，或当前系统不支持此格式。")}</p>}
  </>;
}
