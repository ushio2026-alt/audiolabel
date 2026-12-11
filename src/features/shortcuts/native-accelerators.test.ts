import { expect, it } from "vitest";
import { nativeAccelerator } from "./native-accelerators";
it("keeps Space playback in the web dispatcher so focused scroll areas cannot consume it", () => {
  expect(nativeAccelerator("Space")).toBeUndefined();
  expect(nativeAccelerator("Shift+Space")).toBeUndefined();
  expect(nativeAccelerator("Meta+KeyO")).toBe("Cmd+KeyO");
});

it("keeps shifted menu bindings from shadowing their unshifted AppKit equivalents", () => {
  expect(nativeAccelerator("Meta+Shift+KeyO")).toBeUndefined();
  expect(nativeAccelerator("Shift+Meta+KeyW")).toBeUndefined();
  expect(nativeAccelerator("Meta+KeyO")).toBe("Cmd+KeyO");
});
