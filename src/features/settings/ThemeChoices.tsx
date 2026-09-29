import { useId } from "react";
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
  const id = useId();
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
            <svg viewBox="0 0 180 90" preserveAspectRatio="none">
              <defs>
                <clipPath id={`${id}-${theme}-left`}>
                  <rect width="90" height="90" />
                </clipPath>
                <clipPath id={`${id}-${theme}-right`}>
                  <rect x="90" width="90" height="90" />
                </clipPath>
              </defs>
              {(theme === "system" ? ["light", "dark"] : [theme]).map(
                (surface, index) => (
                  <g
                    key={surface}
                    className={`theme-scene-${surface}`}
                    clipPath={
                      theme === "system"
                        ? `url(#${id}-${theme}-${index ? "right" : "left"})`
                        : undefined
                    }
                  >
                    <rect
                      className="theme-scene-background"
                      width="180"
                      height="90"
                    />
                    <rect
                      className="theme-scene-sidebar"
                      width="40"
                      height="90"
                    />
                    <rect
                      className="theme-scene-window"
                      x="54"
                      y="21"
                      width="112"
                      height="78"
                      rx="6"
                    />
                    <g className="theme-scene-line">
                      <rect x="66" y="34" width="45" height="5" rx="2.5" />
                      <rect x="66" y="47" width="85" height="5" rx="2.5" />
                      <rect x="66" y="60" width="68" height="5" rx="2.5" />
                    </g>
                  </g>
                ),
              )}
            </svg>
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
