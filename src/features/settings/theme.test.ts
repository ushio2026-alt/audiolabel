import { expect, it } from "vitest";
import { resolveTheme } from "./use-theme";
import validate from "../../lib/generated/config-validator.js";
import defaults from "../../../config/defaults.json";
it("follows both system transitions and preserves explicit theme choices", () => {
  expect(resolveTheme("system", true)).toBe("dark");
  expect(resolveTheme("system", false)).toBe("light");
  expect(resolveTheme("light", true)).toBe("light");
  expect(resolveTheme("dark", false)).toBe("dark");
});
it("accepts independent theme profiles and rejects unknown or invalid overrides", () => {
  const config = {
    ...defaults,
    workspace: { ...defaults.workspace, theme: "system" },
    appearance: {
      themes: {
        light: { accentColor: null, fontSize: 16 },
        dark: { accentColor: "#123456", fontFamily: "Menlo" },
      },
    },
  };
  expect(validate(config)).toBe(true);
  expect(
    validate({
      ...config,
      appearance: { themes: { dark: { fontSize: 200 } } },
    }),
  ).toBe(false);
  expect(
    validate({
      ...config,
      appearance: { themes: { dark: { customIcons: {} } } },
    }),
  ).toBe(false);
});
