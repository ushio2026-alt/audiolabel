import { expect, it } from "vitest";
import {
  captureBinding,
  normalizeBinding,
  resolveBindings,
  shortcutError,
} from "./shortcuts";
import { targetPlatform } from "../../../scripts/target-platform.mjs";
it("binds focus to V and keeps the selection tool on Shift+V with conflict detection", () => {
  expect(resolveBindings().focusView).toBe("KeyV");
  expect(resolveBindings().selectTool).toBe("Shift+KeyV");
  expect(shortcutError({})).toBeNull();
  expect(shortcutError({ play: "KeyV" })).toContain("冲突");
  expect(shortcutError({ focusView: "", play: "KeyV" })).toBeNull();
});
it("merges legacy overrides, supports clearing, and detects conflicts with platform defaults", () => {
  expect(resolveBindings({ play: "KeyP" }).play).toBe("KeyP");
  expect(resolveBindings({ play: "" }).play).toBe("");
  expect(shortcutError({ play: "KeyB" })).toContain("冲突");
  expect(
    shortcutError({ play: "Control+Meta+KeyP", annotate: "Meta+Control+KeyP" }),
  ).toContain("冲突");
  expect(shortcutError({ play: "Bogus" })).toContain("无效");
  expect(shortcutError({ play: "", annotate: "" })).toBeNull();
});
it("captures exact modifiers and canonicalizes combinations", () => {
  expect(
    captureBinding({
      code: "KeyP",
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: true,
    }),
  ).toBe("Shift+Meta+KeyP");
  expect(captureBinding({ code: "Backspace", key: "Delete", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false })).toBe("Delete");
  expect(normalizeBinding("Meta+Shift+KeyP")).toBe("Shift+Meta+KeyP");
  expect(normalizeBinding("Meta+Meta+KeyP")).toBeNull();
  expect(normalizeBinding("Shift")).toBeNull();
});
it("selects the compilation target instead of the host for cross builds", () => {
  expect(targetPlatform(["--target", "aarch64-apple-darwin"])).toBe("macos");
  expect(targetPlatform(["--target=x86_64-pc-windows-msvc"])).toBe("windows");
  expect(targetPlatform(["--target", "x86_64-unknown-linux-gnu"])).toBe(
    "linux",
  );
  expect(() =>
    targetPlatform(["--target", "wasm32-unknown-unknown"]),
  ).toThrow();
});
