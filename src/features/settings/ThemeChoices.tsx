import type { ThemeMode } from "./appearance";
import { Button } from "../../components/ui/button";
import { t } from "../../lib/i18n";
export function ThemeChoices({
  value,
  onChange,
}: {
  value: ThemeMode;
  onChange: (value: ThemeMode) => void;
}) {
  return (
    <div className="theme-choices" role="group" aria-label={t("主题")}>
      {(["system", "light", "dark"] as const).map((theme) => (
        <Button
          key={theme}
          variant="ghost"
          className="theme-choice"
          aria-pressed={value === theme}
          onClick={() => onChange(theme)}
        >
          <span
            className={`theme-thumbnail theme-thumbnail-${theme}`}
            aria-hidden="true"
          >
            <span className="theme-thumbnail-sidebar" />
            <span className="theme-thumbnail-window">
              <i />
              <i />
              <i />
            </span>
          </span>
          <span>
            {t(
              theme === "system" ? "系统" : theme === "light" ? "浅色" : "深色",
            )}
          </span>
        </Button>
      ))}
    </div>
  );
}
