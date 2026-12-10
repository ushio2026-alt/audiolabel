import { open } from "@tauri-apps/plugin-dialog";
import { useRef } from "react";
import { ArrowDown, ArrowUp, FolderOpen, Plus, Trash2 } from "lucide-react";
import type { AppConfig } from "../../lib/contracts";
import { errorText } from "../../lib/errors";
import { native } from "../../lib/desktop";
import { t } from "../../lib/i18n";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { IconButton, Input } from "../../components/ui/controls";
import { annotationStorage } from "./annotation-storage";
type Annotation = NonNullable<AppConfig["annotation"]>;
type Props = { value: Annotation | undefined; onChange: (value: Annotation) => void; onError: (error: string) => void; mode: "read" | "save" };
export function AnnotationLocationSettings({ value, onChange, onError, mode }: Props) {
  const saveInput = useRef<HTMLInputElement>(null);
  const readInputs = useRef<(HTMLInputElement | null)[]>([]);
  const storage = annotationStorage(value);
  const preserveStructure = storage.preserveDirectoryStructure ?? !!storage.saveDirectory;
  const update = (patch: Partial<typeof storage>) => onChange({ timePrecision: "milliseconds", ...value, ...storage, ...(patch.saveDirectory && !storage.saveDirectory && storage.preserveDirectoryStructure === undefined ? { preserveDirectoryStructure: false } : {}), ...patch, directory: null });
  const choose = async (directory: string | null, accept: (directory: string) => void) => {
    try {
      const result = await open({ directory: true, multiple: false, title: t(mode === "read" ? "标注文件读取位置" : "标注文件输出位置"), defaultPath: directory ?? undefined });
      if (typeof result === "string") accept(result);
    } catch (error) { onError(errorText(error)); }
  };
  if (mode === "save") return <div className="annotation-save-location"><div className="annotation-directory-setting">
    <Input ref={saveInput} aria-label={t("标注文件输出位置")} placeholder={t("音频所在目录（默认）")} value={storage.saveDirectory ?? ""}
      onChange={event => update({ saveDirectory: event.target.value || null })} />
    <div><Button variant="outline" size="small" disabled={!native} onClick={() => void choose(storage.saveDirectory, saveDirectory => update({ saveDirectory }))}><FolderOpen size={14} />{t("选择目录")}</Button>
      {storage.saveDirectory && <Button variant="ghost" size="small" onClick={() => { saveInput.current?.focus(); update({ saveDirectory: null }); }}>{t("恢复默认")}</Button>}</div>
  </div>
    {storage.saveDirectory && <div className="annotation-save-options">
      <div className="annotation-save-structure">
        <Switch showLabel label={t("保留音频所在目录结构")} checked={preserveStructure} onChange={preserveDirectoryStructure => update({ preserveDirectoryStructure })} />
        {preserveStructure && <label>{t("保留层级")}<Input aria-label={t("保留层级")} type="number" min={1} max={16} step={1} value={storage.directoryDepth} onChange={event => update({ preserveDirectoryStructure: true, directoryDepth: Number(event.target.value) })} /></label>}
      </div>
      {storage.preserveDirectoryStructure === undefined
        ? <p className="setting-hint">{t("当前沿用旧版目录分组；调整开关或层级后启用新规则，旧标注不会移动。")}</p>
        : preserveStructure && <p className="setting-hint">{t("保留最近的 1–16 层父目录，不含工作区根目录；不足时取实际层级。")}</p>}
    </div>}
  </div>;
  const locations = storage.readLocations;
  const replace = (index: number, patch: Partial<(typeof locations)[number]>) => update({ readLocations: locations.map((location, i) => i === index ? { ...location, ...patch } : location) });
  const move = (index: number, direction: number) => {
    const next = [...locations]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; update({ readLocations: next });
  };
  return <div className="annotation-read-locations">
    {locations.map((location, index) => <div className="annotation-read-location" key={index}>
      <Input ref={element => { readInputs.current[index] = element; }} aria-label={`${t("读取位置")} ${index + 1}`} placeholder={t("音频所在目录（默认）")} value={location.directory ?? ""}
        onChange={event => replace(index, { directory: event.target.value || null })} />
      <div className="annotation-location-actions">
        <IconButton variant="outline" disabled={!native} label={`${t("选择目录")} ${index + 1}`} onClick={() => void choose(location.directory, directory => replace(index, { directory }))}><FolderOpen size={14} /></IconButton>
        <label>{t("读取深度")}<Input aria-label={`${t("读取深度")} ${index + 1}`} type="number" min={0} max={16} step={1} value={location.depth} onChange={event => replace(index, { depth: Number(event.target.value) })} /></label>
        {locations.length > 1 && <div className="annotation-location-order">
          <IconButton disabled={index === 0} label={`${t("上移读取位置")} ${index + 1}`} onClick={() => move(index, -1)}><ArrowUp size={14} /></IconButton>
          <IconButton disabled={index === locations.length - 1} label={`${t("下移读取位置")} ${index + 1}`} onClick={() => move(index, 1)}><ArrowDown size={14} /></IconButton>
          <IconButton label={`${t("删除读取位置")} ${index + 1}`} onClick={() => { readInputs.current[Math.min(index, locations.length - 2)]?.focus(); update({ readLocations: locations.filter((_, i) => i !== index) }); }}><Trash2 size={14} /></IconButton>
        </div>}
      </div>
    </div>)}
    <Button size="small" variant="outline" disabled={locations.length >= 8} onClick={() => update({ readLocations: [...locations, { directory: null, depth: 0 }] })}><Plus size={14} />{t("添加读取位置")}</Button>
    {!value?.readLocations && value?.directory && <p className="setting-hint">{t("旧配置继续使用原分组目录；编辑路径后启用独立读写与按深度查找，原文件保留。")}</p>}
  </div>;
}
