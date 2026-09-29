import { expect, it } from "vitest";
import { searchSettings, editorDefaults } from "./settings-model";
import config from "../../../config/defaults.json";
import type { AppConfig } from "../../lib/contracts";
it("finds exact names, multiple search terms and English labels rather than only category keywords", () => {
  expect(searchSettings("左侧栏宽度").map((i) => i[0])).toEqual(["leftWidth"]);
  expect(searchSettings("  波形   网格  ").map((i) => i[0])).toEqual([
    "waveGrid",
    "waveGridColor",
  ]);
  expect(searchSettings("不存在")).toEqual([]);
});
it("merges older settings and partial drawing preferences without discarding defaults", () => {
  const old = config as AppConfig;
  expect(editorDefaults(old).display.waveBackground).toBeNull();
  const next = editorDefaults({
    ...old,
    editor: {
      mode: "both",
      display: { palette: "roseus" },
      time: { precision: "6" },
    },
  });
  expect(next.mode).toBe("both");
  expect(next.display.palette).toBe("roseus");
  expect(next.display.fftSize).toBe(4096);
  expect(next.time).toEqual({ format: "clock", precision: "6" });
});
