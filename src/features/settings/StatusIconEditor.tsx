import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ImagePlus, RotateCcw, MessageSquare } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, IconButton, Slider, Select } from "../../components/ui/controls";
import { Spinner } from "../../components/ui/spinner";
import { t } from "../../lib/i18n";
import { CustomIcon, type CustomIconValue, type FileStatusIcons, type IconFit } from "../workbench/FileStatusIcon";
import { statusLabels, statusEmoji, type FileStatus } from "../workbench/file-status";
import { cropBounds, drawIcon, type Crop } from "./status-icon-media";
import { StatusIconSession } from "./status-icon-session";
import { client } from "../../lib/desktop";
import "./status-icons.css";
import { StatusIconAnimation } from "./StatusIconAnimation";
const fits = [{value:"contain",label:"完整显示"},{value:"cover",label:"等比铺满（居中裁切）"},{value:"fill",label:"拉伸"}] as const;

export function StatusIconEditor({ value = {}, size = 16, onChange }: { value?: FileStatusIcons; size?: number; onChange: (icons: FileStatusIcons) => void }) {
  return <IconEditor value={value} size={size} onChange={onChange} options={statusOptions} />;
}
type IconOption<K extends string> = { key: K; label: string; fallback: ReactNode };
const statusOptions = (Object.keys(statusLabels) as FileStatus[]).filter(key => key !== "loading")
  .map(key => ({ key, label: statusLabels[key], fallback: statusEmoji[key] }));
const markerOptions = [{ key: "marker", label: "标注标签", fallback: <MessageSquare size={14} /> }] as const;

export function MarkerIconEditor({ value, onChange }: { value?: CustomIconValue | null; onChange: (value: CustomIconValue | null) => void }) {
  return <IconEditor options={markerOptions} value={{ marker: value ?? undefined }} size={14}
    onChange={next => onChange(next.marker ?? null)} />;
}

function IconEditor<K extends string>({ value, size, onChange, options }: {
  value: Partial<Record<K, CustomIconValue>>; size: number;
  onChange: (value: Partial<Record<K, CustomIconValue>>) => void; options: readonly IconOption<K>[];
}) {
  const [target, setTarget] = useState<K>(options[0].key);
  const targetLabel = options.find(option => option.key === target)!.label;
  const [session] = useState(() => new StatusIconSession(client));
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { media, busy } = state;
  const error = state.error ? t(state.error.message) : "";
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, zoom: 1 });
  const [fit, setFit] = useState<IconFit>("contain"), [frame, setFrame] = useState(0);
  const input = useRef<HTMLInputElement>(null), stage = useRef<HTMLCanvasElement>(null);
  const mountStage = useCallback((node: HTMLCanvasElement | null) => { stage.current = node; if (node) setFrame(v => v + 1); }, []);
  const previews = useRef<(HTMLCanvasElement | null)[]>([]);
  const drag = useRef<{ x: number; y: number; crop: Crop } | undefined>(undefined);
  useEffect(() => session.dispose, [session]);
  useEffect(() => {
    if (media) {
      setCrop({ x: media.width / 2, y: media.height / 2, zoom: 1 });
      setFit(state.fit);
    }
  }, [media, state.fit]);
  const close = session.close;
  const choose = (status: K) => { setTarget(status); input.current?.click(); };
  const load = (file: File) => session.load(file);
  const edit = (status: K) => {
    const icon = value[status]; if (!icon || typeof icon === "string") return;
    setTarget(status);
    return session.edit(icon);
  };
  const apply = () => session.apply(crop, fit, icon => onChange({ ...value, [target]: icon }));
  const update = (next: Crop) => { if (media) setCrop(cropBounds(media.width, media.height, next)); };
  useEffect(() => {
    if (!media || media.animated || !stage.current) return;
    const ctx = stage.current.getContext("2d"); if (!ctx) return;
    const bounds = cropBounds(media.width, media.height, crop), scale = 240 / bounds.size;
    ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 320, 320);
    ctx.drawImage(media.source, 160 - bounds.x * scale, 160 - bounds.y * scale, media.width * scale, media.height * scale);
    ctx.fillStyle = "rgba(0,0,0,.55)";
    ctx.fillRect(0, 0, 320, 40); ctx.fillRect(0, 280, 320, 40); ctx.fillRect(0, 40, 40, 240); ctx.fillRect(280, 40, 40, 240);
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1; ctx.strokeRect(40.5, 40.5, 239, 239);
    ctx.strokeStyle = "rgba(255,255,255,.4)"; ctx.beginPath();
    for (const p of [120,200]) { ctx.moveTo(p,40); ctx.lineTo(p,280); ctx.moveTo(40,p); ctx.lineTo(280,p); } ctx.stroke();
    for (const canvas of previews.current) if (canvas) drawIcon(canvas, media, crop);
  }, [media, crop, frame]);
  return <div className="status-icon-editor">
    <p className="setting-hint">{t("静态图片支持 PNG、JPG、SVG；动态图支持 GIF、WebM（需系统支持），每个文件最多 15MB。确认后自动保存。")}</p>
    <input ref={input} type="file" hidden accept=".png,.jpg,.jpeg,.svg,.gif,.webm" aria-label={t("选择图标图片文件")} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void load(file); }} />
    {options.map(({ key: status, label, fallback }) => <div className="status-icon-setting" key={status}>
      <span className="status-icon-name"><CustomIcon value={value[status]} pixels={size} fallback={fallback} />{t(label)}</span>
      <Button variant="outline" disabled={busy} onClick={() => choose(status)} aria-label={t("选择图标：{0}", [t(label)])}><ImagePlus size={15} />{t("选择图片")}</Button>
      {typeof value[status] === "object" && <Button variant="outline" disabled={busy} onClick={()=>void edit(status)} aria-label={t("调整动态图：{0}",[t(label)])}>{t("调整显示")}</Button>}
      <IconButton label={t("恢复默认图标：{0}", [t(label)])} disabled={!value[status] || busy} onClick={() => { const next = { ...value }; delete next[status]; onChange(next); }}><RotateCcw size={15} /></IconButton>
    </div>)}
    {busy && !media && <p role="status"><Spinner />{t("正在读取图片…")}</p>}
    {error && !media && <p className="template-error" role="alert">{error}</p>}
    {media && <Dialog open className="status-icon-dialog" title={t(media.animated ? "动态图显示：{0}" : "裁剪图标：{0}", [t(targetLabel)])} description={t(media.animated ? "选择适合图标的显示方式，无需逐帧裁剪。" : "拖动图片或使用方向键调整位置，缩放后选取正方形区域。")}
      onClose={close} footer={<><Button variant="outline" onClick={close}>{t("取消")}</Button><Button disabled={busy} onClick={()=>void apply()}>{t("使用此图标")}</Button></>}>
      {media.animated ? <>
        <StatusIconAnimation media={media} fit={fit} />
        <div className="status-icon-adjust"><span>{t("显示方式")}</span><Select disabled={busy} label={t("动态图显示方式")} value={fit} options={fits.map(f=>({...f,label:t(f.label)}))} onChange={v=>setFit(v as IconFit)} /></div>
        <p className="setting-hint">{t("默认完整显示；等比铺满会裁去边缘，拉伸可能变形。仅可见行播放，减少动态效果时使用静态封面。")}</p>
        <p className="setting-hint">{t("动态图最多 1600 万像素，最长边 8192px；WebM 最长 30 秒。")}</p>
      </> : <><div className="status-icon-crop-layout">
        <canvas className="status-icon-crop" ref={mountStage} width={640} height={640} tabIndex={0} role="group" aria-label={t("图片裁剪区域，方向键移动，Shift 加速，Home 居中")}
          onKeyDown={e => { if (busy) return; if (e.key === "Home") { e.preventDefault(); update({ x: media.width/2, y: media.height/2, zoom: 1 }); } else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); const step = cropBounds(media.width,media.height,crop).size/240*(e.shiftKey?10:1); update({ ...crop, x:crop.x+(e.key==="ArrowLeft"?step:e.key==="ArrowRight"?-step:0), y:crop.y+(e.key==="ArrowUp"?step:e.key==="ArrowDown"?-step:0) }); } }}
          onPointerDown={e => { if(busy || e.button!==0) return; e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); drag.current={x:e.clientX,y:e.clientY,crop}; }}
          onPointerMove={e => { const start=drag.current; if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return; const scale=240/cropBounds(media.width,media.height,start.crop).size*e.currentTarget.getBoundingClientRect().width/320; update({...start.crop,x:start.crop.x-(e.clientX-start.x)/scale,y:start.crop.y-(e.clientY-start.y)/scale}); }}
          onPointerUp={()=>{drag.current=undefined;}} onPointerCancel={()=>{drag.current=undefined;}} onLostPointerCapture={()=>{drag.current=undefined;}} />
        <div className="status-icon-preview"><strong>{t("显示预览")}</strong>{[16,32,64].map((pixels,i)=><div key={pixels}><canvas ref={e=>{previews.current[i]=e;}} width={128} height={128} style={{width:pixels,height:pixels}} aria-label={`${pixels}px`} /><small>{pixels}px</small></div>)}<p className="setting-hint">{t("图标显示尺寸：{0}px", [size])}</p></div>
      </div>
      <div className="status-icon-adjust"><span>{t("缩放")}</span><Slider label={t("图标缩放")} min={1} max={8} step={.01} value={[crop.zoom]} disabled={busy} onChange={([zoom])=>update({...crop,zoom})}/><span>{crop.zoom.toFixed(2)}×</span><IconButton label={t("重置选区")} disabled={busy} onClick={()=>update({x:media.width/2,y:media.height/2,zoom:1})}><RotateCcw size={15}/></IconButton></div>
      </>}
      {busy && <p role="status"><Spinner />{t("正在读取图片…")}</p>}{error && <p role="alert" className="template-error">{error}</p>}
    </Dialog>}
  </div>;
}
