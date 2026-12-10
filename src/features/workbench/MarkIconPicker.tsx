import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Bookmark, Check, ChevronDown, Circle, Flag, Headphones, Heart, ImagePlus, Search, Star, Tag, X } from "lucide-react";
import groups from "../../../config/file-mark-icons.json";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Button } from "../../components/ui/button";
import { Input, Tooltip } from "../../components/ui/controls";
import { errorText } from "../../lib/errors";
import { t, useLocale } from "../../lib/i18n";
import { exportPoster, loadIconMedia } from "../settings/status-icon-media";
import type { MarkChange, MarkImage } from "./file-marks";

const shapes = new Map(Object.entries({ tag: Tag, flag: Flag, star: Star, bookmark: Bookmark, circle: Circle, check: Check, headphones: Headphones, heart: Heart }));
const catalog = new Map(groups.flatMap(group => group.icons.map(item => [item[0], item] as const)));
export const MarkImages = createContext<MarkImage[]>([]);
const recentKey = "audiolabel.recent-mark-icons";
function recentIcons(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(ids) ? ids.filter(id => typeof id === "string").slice(0, 8) : [];
  } catch { return []; }
}
export function rememberMarkIcon(id: string) {
  try { localStorage.setItem(recentKey, JSON.stringify([id, ...recentIcons().filter(key => key !== id)].slice(0, 8))); }
  catch { /* Icon selection remains available without browser storage. */ }
}

export function MarkIcon({ icon, size = 14 }: { icon: string; size?: number }) {
  const images = useContext(MarkImages);
  const custom = icon.startsWith("custom:") && images.find(image => image.id === icon);
  const Shape = shapes.get(icon);
  return <span className="mark-icon" aria-hidden="true" style={{width:size, height:size, fontSize:size}}>
    {custom ? <img src={custom.data} alt="" /> : Shape ? <Shape/> : <span className="mark-emoji">{catalog.has(icon) ? icon : "🏷️"}</span>}
  </span>;
}

export function MarkIconPicker({value, onChange, save}: {
  value: string; onChange: (icon: string) => void; save: (change: MarkChange) => Promise<void>;
}) {
  const locale = useLocale(), images = useContext(MarkImages);
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null), uploadInput = useRef<HTMLInputElement>(null);
  const decode = useRef<AbortController | null>(null);
  useEffect(() => () => decode.current?.abort(), []);
  const lang = locale === "en" ? 2 : 1;
  const needle = query.trim().toLowerCase();
  const customItems = images.map(image => [image.id, image.name, image.name]);
  const sections = groups.map(group => ({title: locale === "en" ? group.en : group.zh,
    items: group.icons.filter(item => item.join(" ").toLowerCase().includes(needle))}));
  if (customItems.length) sections.unshift({title:t("自定义图片"),items:customItems.filter(item => item[1].toLowerCase().includes(needle))});
  const recent = recentIcons().flatMap(id => {
    const item = catalog.get(id) ?? customItems.find(item => item[0] === id);
    return item ? [item] : [];
  });
  if (!needle && recent.length) sections.unshift({title:t("最近使用"),items:recent});

  async function upload(file: File) {
    if (busy) return;
    const controller = new AbortController();
    decode.current = controller;
    setBusy(true); setError("");
    try {
      if (!/\.(png|jpe?g|svg|gif)$/i.test(file.name)) throw new Error("请选择 PNG、JPG、SVG 或 GIF 图片");
      const media = await loadIconMedia(file, controller.signal);
      let data: string;
      try { data = exportPoster(media, "contain", 64); } finally { media.dispose(); }
      controller.signal.throwIfAborted();
      const id = "custom:" + crypto.randomUUID();
      const name = [...file.name.replace(/\.[^.]+$/, "").trim()].slice(0, 64).join("") || t("自定义图片");
      await save({kind:"addImage", id, name, data});
      if (!controller.signal.aborted) { onChange(id); setOpen(false); }
    } catch (e) { if (!controller.signal.aborted) setError(errorText(e)); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    setBusy(true); setError("");
    try { await save({kind:"deleteImage", id}); if (value === id) onChange("tag"); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }

  return <Popover modal open={open} onOpenChange={next => { if (!busy) { setOpen(next); setQuery(""); setError(""); } }}>
    <PopoverTrigger asChild><Button variant="outline" className="mark-picker-trigger" aria-label={t("标记图标")}>
      <MarkIcon icon={value} size={24}/><ChevronDown size={14}/></Button></PopoverTrigger>
    <PopoverContent className="mark-picker" aria-label={t("选择标记图标")} onOpenAutoFocus={e => {e.preventDefault(); input.current?.focus();}}>
      <div className="mark-picker-tools">
        <div className="search-field"><Search size={14}/><Input ref={input} aria-label={t("搜索图标")} placeholder={t("搜索图标")} value={query} onChange={e => setQuery(e.target.value)}/></div>
        <Tooltip content={t("上传图片")}><Button size="icon" variant="ghost" aria-label={t("上传图片")} disabled={busy} onClick={() => uploadInput.current?.click()}><ImagePlus size={17}/></Button></Tooltip>
        <input hidden type="file" ref={uploadInput} accept=".png,.jpg,.jpeg,.svg,.gif" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file);
        }}/>
      </div>
      {error && <p className="annotation-preview-error" role="alert">{t(error)}</p>}
      <div className="mark-icon-sections" onKeyDown={e => {
        const offset: Record<string,number> = {ArrowRight:1, ArrowLeft:-1, ArrowDown:8, ArrowUp:-8};
        if (!(e.key in offset)) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".mark-icon-choice"));
        const index = buttons.indexOf(e.target as HTMLButtonElement);
        if (index < 0) return;
        e.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, index + offset[e.key]))]?.focus();
      }}>
        {sections.filter(group => group.items.length).map(group => <section key={group.title} aria-label={group.title}>
          <h4>{group.title}</h4><div className="mark-icon-grid">{group.items.map(item => <div key={item[0]} className="mark-icon-cell">
            <Tooltip content={item[lang]}><Button size="icon" variant="ghost" className="mark-icon-choice" disabled={busy}
              aria-label={item[lang]} aria-pressed={value === item[0]} onClick={() => {onChange(item[0]); setOpen(false);}}>
              <MarkIcon icon={item[0]} size={22}/></Button></Tooltip>
            {item[0].startsWith("custom:") && <Tooltip content={t("删除图片，关联标记恢复默认图标")}><Button size="icon" variant="ghost" className="mark-image-delete"
              aria-label={t("删除图片 {0}",[item[lang]])} disabled={busy} onClick={() => void remove(item[0])}><X size={11}/></Button></Tooltip>}
          </div>)}</div>
        </section>)}
        {sections.every(s => !s.items.length) && <p className="muted">{t("没有匹配的图标")}</p>}
      </div>
    </PopoverContent>
  </Popover>;
}
