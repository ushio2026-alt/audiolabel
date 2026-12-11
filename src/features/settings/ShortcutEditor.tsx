import { useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { IconButton } from "../../components/ui/controls";
import { SearchInput } from "../../components/ui/search-input";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogAction,
} from "../../components/ui/alert-dialog";
import { ShortcutKeys } from "../../components/ui/kbd";
import { t } from "../../lib/i18n";
import { actions, shortcutCategories } from "../shortcuts/actions";
import {
  MAX_SEQUENCE_STEPS,
  bindingParts,
  captureBinding,
  resolveBindings,
  type Bindings,
} from "../shortcuts/shortcuts";
export function ShortcutEditor({
  value,
  onChange,
}: {
  value: Partial<Bindings>;
  onChange: (v: Partial<Bindings>) => void;
}) {
  const [query, setQuery] = useState(""),
    [recording, setRecording] = useState<string | null>(null);
  const [category, setCategory] = useState<(typeof shortcutCategories)[number] | "全部">("全部");
  const [steps, setSteps] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const cancelRecording = () => {
    setRecording(null);
    setSteps([]);
  };
  const bindings = resolveBindings(value);
  const rows = actions.filter((a) =>
    (category === "全部" || category === a.category) &&
    `${t(a.label)} ${t(a.category)} ${t(a.description)} ${bindings[a.id]} ${bindingParts(bindings[a.id]).join(" ")}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="shortcut-tools">
        <SearchInput
          aria-label={t("搜索操作或快捷键")}
          placeholder={t("搜索操作或快捷键")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          variant="outline"
          onClick={() => {
            cancelRecording();
            setConfirmReset(true);
          }}
        >
          <RotateCcw size={14} />
          {t("全部恢复默认")}
        </Button>
      </div>
      <div className="shortcut-categories" role="group" aria-label={t("快捷键分类")}>
        {(["全部", ...shortcutCategories] as const).map(item =>
          <Button key={item} size="small" variant="outline" aria-pressed={category === item}
            onClick={() => { cancelRecording(); setCategory(item); }}>{t(item)}</Button>
        )}
      </div>
      <p className="setting-hint">
        {t(
          "可连续录入最多 4 步，按 Enter 或点击完成确认，Esc 取消。使用时各步间隔不超过 1.5 秒；清除可停用。",
        )}
      </p>
      {shortcutCategories.map(group => {
        const items = rows.filter(action => action.category === group);
        if (!items.length) return null;
        return <section key={group} className="shortcut-group" aria-label={t(group)}>
          <h4 className="settings-subtitle">{t(group)}</h4>
          <div className="settings-group shortcut-list">
            {items.map((a) => (
              <div className="shortcut-row" key={a.id}>
                <span>
                  {t(a.label)}
                  <small>{t(a.description)}</small>
                </span>
                <Button
                  variant="outline"
                  className="shortcut-recorder"
                  data-shortcut-recorder
                  data-recording={recording === a.id}
                  data-escape-local={recording === a.id || undefined}
                  aria-label={`${t("设置快捷键")}：${t(a.label)}`}
                  onClick={(e) => {
                    e.currentTarget.focus();
                    setSteps([]);
                    setRecording(a.id);
                  }}
                  onBlur={cancelRecording}
                  onKeyDown={(e) => {
                    if (
                      recording !== a.id ||
                      e.nativeEvent.isComposing ||
                      e.repeat
                    )
                      return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.code === "Escape") {
                      cancelRecording();
                      return;
                    }
                    if (
                      e.code === "Enter" &&
                      steps.length &&
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.altKey &&
                      !e.shiftKey
                    ) {
                      onChange({ ...value, [a.id]: steps.join(" ") });
                      cancelRecording();
                      return;
                    }
                    const binding = captureBinding(e.nativeEvent);
                    if (binding) {
                      setSteps((current) =>
                        current.length < MAX_SEQUENCE_STEPS
                          ? [...current, binding]
                          : current,
                      );
                    }
                  }}
                >
                  {recording === a.id ? (
                    steps.length ? (
                      <ShortcutKeys binding={steps.join(" ")} />
                    ) : (
                      t("请按快捷键…")
                    )
                  ) : bindings[a.id] ? (
                    <ShortcutKeys binding={bindings[a.id]} />
                  ) : (
                    t("未分配")
                  )}
                </Button>
                {recording === a.id && (
                  <Button
                    variant="outline"
                    disabled={!steps.length}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange({ ...value, [a.id]: steps.join(" ") });
                      cancelRecording();
                    }}
                  >
                    {t("完成")}
                  </Button>
                )}
                <IconButton
                  label={`${t("清除快捷键")}：${t(a.label)}`}
                  onClick={() => onChange({ ...value, [a.id]: "" })}
                >
                  <X size={14} />
                </IconButton>
                <IconButton
                  label={`${t("恢复默认快捷键")}：${t(a.label)}`}
                  onClick={() => {
                    const next = { ...value };
                    delete next[a.id];
                    onChange(next);
                  }}
                >
                  <RotateCcw size={14} />
                </IconButton>
              </div>
            ))}
          </div>
        </section>;
      })}
      {rows.length === 0 && <p role="status">{t("没有匹配的设置")}</p>}
      <AlertDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={t("恢复全部快捷键？")}
        description={t(
          "所有自定义快捷键将恢复为当前平台的默认值。点击设置窗口的保存后生效。",
        )}
        footer={
          <>
            <AlertDialogCancel asChild>
              <Button variant="outline">{t("取消")}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                onClick={() => {
                  onChange({});
                  setConfirmReset(false);
                }}
              >
                {t("全部恢复默认")}
              </Button>
            </AlertDialogAction>
          </>
        }
      />
    </>
  );
}
