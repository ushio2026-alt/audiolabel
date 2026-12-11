import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Combobox } from "../../components/ui/combobox";
import { t } from "../../lib/i18n";

type Family = { name: string; monospace: boolean };
let catalog: Promise<{ all: string[]; mono: string[] }> | undefined;

function readFonts() {
  catalog ??= invoke<Family[]>("system_fonts").then(fonts => {
    const compare = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }).compare;
    const sorted = fonts.sort((a, b) => compare(a.name, b.name));
    return { all: sorted.map(f => f.name), mono: sorted.filter(f => f.monospace).map(f => f.name) };
  }).catch(error => { catalog = undefined; throw error; });
  return catalog;
}

export function SystemFontPicker({ id, label, value, onChange, suggestions }: {
  id: "fontFamily" | "monoFontFamily"; label: string; value: string; onChange: (value: string) => void; suggestions: string[];
}) {
  const [fonts, setFonts] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const request = async () => {
    if (!isTauri() || fonts) return;
    try {
      const result = await readFonts();
      setFonts(id === "monoFontFamily" ? result.mono : result.all);
      setFailed(false);
    } catch { setFailed(true); }
  };
  return <div className="font-picker">
    <Combobox id={id} label={label} value={value} onChange={onChange} maxLength={100}
      placeholder={t("系统默认")} suggestions={fonts ?? suggestions} onRequestSuggestions={request} />
    {fonts && <small className="setting-hint">{t("已识别 {0} 个字体家族", [fonts.length])}</small>}
    {failed && <small role="status">{t("无法读取系统字体，可输入字体名称。")}</small>}
  </div>;
}
