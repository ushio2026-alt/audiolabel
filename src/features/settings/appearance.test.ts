import { expect, it } from "vitest";
import { appearanceSettings, appearanceVariables, updateThemeAppearance } from "./appearance";
import { searchSettings } from "./settings-model";
import config from "../../../config/defaults.json";
import type { AppConfig } from "../../lib/contracts";
it("keeps font defaults and safely quotes local font names", () => {
  const settings = appearanceSettings(config as AppConfig);
  expect(settings.fontSize).toBe(13);
  expect(
    appearanceVariables({ ...settings, fontFamily: 'Test " Font' })[
      "--ui-font-family"
    ],
  ).toBe('"Test \\" Font", var(--font-sans)');
});
it("finds appearance settings and annotation behavior in their functional groups", () => {
  expect(searchSettings("界面字体").map((i) => i[0])).toEqual(["fontFamily"]);
  expect(searchSettings("标注保存").map((i) => i[0])).toContain("autoAdvance");
  expect(searchSettings("图标").map(i => i[0])).toEqual(["fileStatusIcons", "fileStatusIconSize", "markerIcon"]);
});
it("restores theme colors even inside a preview inheriting a custom accent", () => {
  const value = appearanceSettings(config as AppConfig);
  const custom = appearanceVariables({ ...value, accentColor: "#ff0000" });
  const reset = appearanceVariables({ ...value, accentColor: null });
  const effective = { ...custom, ...reset };
  expect(effective["--accent"]).toBe("var(--theme-accent)");
  expect(effective["--accent-soft"]).toBe("var(--theme-accent-soft)");
  expect(effective["--on-accent"]).toBe("var(--theme-on-accent)");
});

it("keeps legacy preferences while allowing independent themes and default resets", () => {
  const legacy: AppConfig = {
    ...(config as AppConfig),
    appearance: { fontSize: 14, accentColor: "#ff0000" },
  };
  const edited = {
    ...legacy,
    appearance: updateThemeAppearance(legacy, "light", {
      fontSize: 16,
      accentColor: null,
    }),
  };
  expect(appearanceSettings(edited, "light")).toMatchObject({
    fontSize: 16,
    accentColor: null,
  });
  expect(appearanceSettings(edited, "dark")).toMatchObject({
    fontSize: 14,
    accentColor: "#ff0000",
  });
  const other = {
    ...edited,
    appearance: updateThemeAppearance(edited, "dark", { fontFamily: "Menlo" }),
  };
  expect(appearanceSettings(other, "light")).toMatchObject({
    fontSize: 16,
    accentColor: null,
  });
  expect(appearanceSettings(other, "dark").fontFamily).toBe("Menlo");
  expect(
    appearanceVariables(appearanceSettings(other, "light"), "light")[
      "--accent"
    ],
  ).toBe("var(--light-theme-accent)");
});
