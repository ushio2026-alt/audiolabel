import { useEffect, useRef, useState, type ReactNode } from "react";
import { statusEmoji, statusIconSize, type FileStatus } from "./file-status";
import { useMotionPlayback } from "../../components/ui/use-motion-playback";
import { acquireStatusIcon, paintStatusVideo } from "./status-icon-resources";
import "./file-status-icon.css";
import { notify } from "../notifications/notifications";
const reportedFailures = new Set<string>();
function reportFailure(key: string, animated: boolean) {
  if (reportedFailures.has(key)) return;
  if (reportedFailures.size >= 8) reportedFailures.delete(reportedFailures.values().next().value!);
  reportedFailures.add(key);
  notify("warning", animated ? "动态图无法播放，已使用静态封面。请在设置中重新选择。" : "自定义状态图标不可用，已恢复默认图标。请在设置中重新选择。", "status-icon");
}
export type IconFit = "contain" | "cover" | "fill";
export type AnimatedStatusIcon = { asset: string; fit: IconFit; poster: string };
export type CustomIconValue = string | AnimatedStatusIcon;
export type FileStatusIcons = Partial<Record<FileStatus, CustomIconValue>>;
/** Keep status text separate; unavailable assets and reduced motion use the saved cover. */
export function FileStatusIcon({ status, icons, size }: { status: FileStatus; icons?: FileStatusIcons; size?: number }) {
  return <CustomIcon value={icons?.[status]} pixels={statusIconSize(size)} fallback={statusEmoji[status]} />;
}

export function CustomIcon({ value, pixels, fallback }: {
  value?: CustomIconValue | null; pixels: number; fallback: ReactNode;
}) {
  const animated = value && typeof value !== "string" ? value : undefined;
  const host = useRef<HTMLSpanElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const playing = useMotionPlayback(host, !!animated);
  const [url, setUrl] = useState("");
  const [failedAsset, setFailedAsset] = useState(""), [failedImage, setFailedImage] = useState("");
  useEffect(() => { setFailedAsset(""); setFailedImage(""); }, [value]);
  const failAsset = () => { if (animated) { setFailedAsset(animated.asset); reportFailure(animated.asset, true); } };
  useEffect(() => {
    setUrl("");
    if (!animated || !playing || failedAsset === animated.asset) return;
    if (animated.asset.endsWith(".webm") && canvas.current) return paintStatusVideo(animated.asset, {canvas: canvas.current,fit:animated.fit,fail:failAsset});
    let live = true; const resource = acquireStatusIcon(animated.asset);
    resource.ready.then(url => { if (live) { reportedFailures.delete(animated.asset); setUrl(url); } }).catch(() => { if (live) failAsset(); });
    return () => { live = false; resource.release(); };
  }, [animated, playing, failedAsset]);
  const source = typeof value === "string" ? value : animated?.poster;
  return <span ref={host} className="file-status-icon" aria-hidden="true" style={{width:pixels,height:pixels,fontSize:`${pixels / 16}em`}}>
    {animated && playing && failedAsset !== animated.asset && (url || animated.asset.endsWith(".webm")) ? (
      animated.asset.endsWith(".webm") ? <canvas ref={canvas} width={pixels * 2} height={pixels * 2} /> :
        <img src={url} alt="" draggable={false} style={{objectFit:animated.fit}} onError={failAsset} />
    ) : source && failedImage !== source ? <img src={source} alt="" draggable={false} onError={()=>{setFailedImage(source);reportFailure(source,false);}} /> : fallback}
  </span>;
}
