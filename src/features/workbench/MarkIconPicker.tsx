import { useRef, useState } from "react";
import { Bookmark, Check, ChevronDown, Circle, Flag, Headphones, Heart, Search, Star, Tag } from "lucide-react";
import groups from "../../../config/file-mark-icons.json";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/controls";
import { t, useLocale } from "../../lib/i18n";

const shapes = new Map(Object.entries({ tag: Tag, flag: Flag, star: Star, bookmark: Bookmark, circle: Circle, check: Check, headphones: Headphones, heart: Heart }));
const catalog = new Map(groups.flatMap(group => group.icons.map(item => [item[0], item] as const)));
const recentKey = "audiolabel.recent-mark-icons";
function recentIcons(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(ids) ? ids.filter(id => catalog.has(id)).slice(0, 8) : [];
  } catch { return []; }
}
export function rememberMarkIcon(id: string) {
  try { localStorage.setItem(recentKey, JSON.stringify([id, ...recentIcons().filter(key => key !== id)].slice(0, 8))); }
  catch { /* Icon selection remains available without browser storage. */ }
}
export function MarkIcon({ icon, size = 14 }: { icon: string; size?: number }) {
  const Icon = shapes.get(icon);
  return Icon ? <Icon size={size} aria-hidden="true"/> : <span aria-hidden="true" className="mark-emoji" style={{fontSize:size}}>{catalog.has(icon) ? icon : "🏷️"}</span>;
}
export function MarkIconPicker({value, onChange}: {value: string; onChange: (icon: string) => void}) {
  const locale = useLocale(), [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const lang = locale === "en" ? 2 : 1;
  const recent = recentIcons();
  const sections = groups.map(group => ({title: locale === "en" ? group.en : group.zh,
    items: group.icons.filter(item => item.join(" ").toLowerCase().includes(query.trim().toLowerCase()))}));
  if (!query.trim() && recent.length) sections.unshift({title:t("最近使用"),items:recent.map(id => catalog.get(id)!)});
  return <Popover modal open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    <PopoverTrigger asChild><Button variant="outline" className="mark-picker-trigger" aria-label={t("标记图标")}>
      <MarkIcon icon={value} size={24}/><ChevronDown size={14}/></Button></PopoverTrigger>
    <PopoverContent className="mark-picker" aria-label={t("选择标记图标")} onOpenAutoFocus={e => {e.preventDefault(); input.current?.focus();}}>
      <div className="search-field"><Search size={14}/><Input ref={input} aria-label={t("搜索图标")} placeholder={t("搜索图标")} value={query} onChange={e => setQuery(e.target.value)}/></div>
      <div className="mark-icon-sections" onKeyDown={e => {
        const offset: Record<string,number> = {ArrowRight:1, ArrowLeft:-1, ArrowDown:8, ArrowUp:-8};
        if (!(e.key in offset)) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const index = buttons.indexOf(e.target as HTMLButtonElement);
        if (index < 0) return;
        e.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, index + offset[e.key]))]?.focus();
      }}>
        {sections.filter(group => group.items.length).map(group => <section key={group.title} aria-label={group.title}>
          <h4>{group.title}</h4><div className="mark-icon-grid">{group.items.map(item => <Button key={item[0]} size="icon" variant="ghost"
            title={item[lang]} aria-label={item[lang]} aria-pressed={value === item[0]} onClick={() => {onChange(item[0]); setOpen(false);}}>
            <MarkIcon icon={item[0]} size={22}/></Button>)}</div>
        </section>)}
        {sections.every(s => !s.items.length) && <p className="muted">{t("没有匹配的图标")}</p>}
      </div>
    </PopoverContent>
  </Popover>;
}
