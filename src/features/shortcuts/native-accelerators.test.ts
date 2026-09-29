import { expect, it } from "vitest";
import { nativeAccelerator } from "./native-accelerators";
it("keeps Space playback in the web dispatcher so focused scroll areas cannot consume it", () => {
  expect(nativeAccelerator("Space")).toBeUndefined();
  expect(nativeAccelerator("Shift+Space")).toBeUndefined();
  expect(nativeAccelerator("Meta+KeyO")).toBe("Cmd+KeyO");
});
