import type { AppConfig } from "../../lib/contracts";
export const appearanceDefaults = {
  fontFamily: "",
  monoFontFamily: "",
  fontSize: 12,
  accentColor: null as string | null,
  reducedMotion: false,
};
export type Appearance = typeof appearanceDefaults;
export type Theme = "light" | "dark";
export type ThemeMode = Theme | "system";
export type ThemeAppearance = Omit<Appearance, "reducedMotion">;
export type AppearanceConfig = Partial<Appearance> & {
  themes?: Partial<Record<Theme, Partial<ThemeAppearance>>>;
};
/** Legacy shared preferences remain the fallback for both independent themes. */
export function appearanceSettings(
  config: AppConfig,
  theme: Theme = "dark",
): Appearance {
  const { themes, ...shared } = config.appearance ?? {};
  return { ...appearanceDefaults, ...shared, ...themes?.[theme] };
}
export function updateThemeAppearance(
  config: AppConfig,
  theme: Theme,
  patch: Partial<ThemeAppearance>,
): AppearanceConfig {
  const current = config.appearance ?? {};
  return {
    ...current,
    themes: {
      ...current.themes,
      [theme]: { ...current.themes?.[theme], ...patch },
    },
  };
}
export function appearanceVariables(
  value: Appearance,
  theme?: Theme,
): Record<string, string> {
  const token = theme ? `--${theme}-theme` : "--theme";
  const rgb = value.accentColor
    ?.slice(1)
    .match(/.{2}/g)
    ?.map((v) => parseInt(v, 16)) ?? [0, 0, 0];
  const lightAccent = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 > 150;
  return {
    "--ui-font-family": value.fontFamily
      ? `${JSON.stringify(value.fontFamily)}, var(--font-sans)`
      : "var(--font-sans)",
    "--ui-mono-family": value.monoFontFamily
      ? `${JSON.stringify(value.monoFontFamily)}, monospace`
      : "ui-monospace, SFMono-Regular, Consolas, monospace",
    "--ui-font-size": `${value.fontSize}px`,
    ...(value.accentColor
      ? {
          "--accent": value.accentColor,
          "--on-accent": lightAccent ? "#112218" : "#ffffff",
          "--accent-soft": `color-mix(in srgb, ${value.accentColor} 16%, var(--panel))`,
        }
      : {
          "--accent": `var(${token}-accent)`,
          "--on-accent": `var(${token}-on-accent)`,
          "--accent-soft": `var(${token}-accent-soft)`,
        }),
  };
}
