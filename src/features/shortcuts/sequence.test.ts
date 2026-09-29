import { expect, it } from "vitest";
import { normalizeBinding, shortcutError } from "./shortcuts";
import { ShortcutSequence } from "./sequence";
import platformDefaults from "@platform-shortcuts";
import { nativeAccelerator, sequenceChords } from "./native-accelerators";
it("accepts bounded sequences and rejects ambiguous prefixes", () => {
  expect(normalizeBinding("Meta+Control+KeyK KeyC")).toBe(
    "Control+Meta+KeyK KeyC",
  );
  expect(normalizeBinding("KeyG KeyA KeyB KeyC KeyD")).toBeNull();
  expect(shortcutError({ play: "KeyG", stop: "KeyG KeyA" })).toContain("冲突");
  expect(shortcutError({ play: "KeyG KeyA", stop: "KeyG KeyB" })).toBeNull();
  expect(nativeAccelerator("KeyG KeyA")).toBeUndefined();
  const steps = sequenceChords(["KeyG Space", "Meta+KeyO"]);
  expect(nativeAccelerator("Space", steps)).toBeUndefined();
  expect(nativeAccelerator("Meta+KeyO", steps)).toBe("Cmd+KeyO");
  expect(
    shortcutError({ play: `KeyG ${platformDefaults.reserved[0]}` }),
  ).toContain("系统保留");
});
it("dispatches only complete sequences, expires, recovers and cancels prefixes", () => {
  const matcher = new ShortcutSequence();
  const bindings = [
    { id: "first", binding: "KeyG KeyA" },
    { id: "second", binding: "KeyG KeyB" },
    { id: "single", binding: "KeyX" },
  ];
  expect(matcher.feed("KeyG", bindings, 0)).toEqual({ handled: true });
  expect(matcher.feed("KeyA", bindings, 100)).toEqual({
    handled: true,
    action: "first",
  });
  matcher.feed("KeyG", bindings, 200);
  expect(matcher.feed("KeyA", bindings, 2000)).toEqual({ handled: false });
  matcher.feed("KeyG", bindings, 2100);
  expect(matcher.feed("KeyX", bindings, 2200)).toEqual({
    handled: true,
    action: "single",
  });
  matcher.feed("KeyG", bindings, 2300);
  expect(matcher.feed("Escape", bindings, 2400)).toEqual({ handled: true });
  expect(matcher.feed("KeyA", bindings, 2500)).toEqual({ handled: false });
  matcher.feed("KeyG", bindings, 2600);
  matcher.reset();
  expect(matcher.feed("KeyB", bindings, 2700)).toEqual({ handled: false });
});
