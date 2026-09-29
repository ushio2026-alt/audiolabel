import { useLayoutEffect, useMemo } from "react";
import type { AppConfig } from "../../lib/contracts";
import {
  appearanceSettings,
  appearanceVariables,
  type Theme,
} from "./appearance";
export function AppearanceRoot({
  config,
  theme,
}: {
  config: AppConfig;
  theme: Theme;
}) {
  const value = useMemo(
    () => appearanceSettings(config, theme),
    [config.appearance, theme],
  );
  useLayoutEffect(() => {
    const root = document.documentElement;
    const variables = appearanceVariables(value);
    for (const [key, value] of Object.entries(variables))
      root.style.setProperty(key, value);
    root.dataset.reducedMotion = String(value.reducedMotion);
    return () => {
      for (const key of Object.keys(variables)) root.style.removeProperty(key);
      delete root.dataset.reducedMotion;
    };
  }, [value]);
  return null;
}
