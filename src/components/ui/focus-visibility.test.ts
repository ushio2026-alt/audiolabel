import { expect, it, vi } from "vitest";
import { installFocusVisibility } from "./focus-visibility";

// Exercise the document listener lifecycle without a browser emulation dependency.
// Native :focus-visible + Radix behavior is covered by the browser fixture.
function setup() {
  const attributes = new Map<string, string>();
  const events = new EventTarget();
  const closest = vi.fn(() => null as unknown);
  const doc = Object.assign(events, {
    documentElement: {
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    },
    activeElement: { closest },
  });
  const dispose = installFocusVisibility(doc as unknown as Document);
  const emit = (type: string, props = {}) => events.dispatchEvent(Object.assign(new Event(type), props));
  return { dispose, emit, closest, origin: () => attributes.get("data-focus-origin") };
}
it("keeps pointer-focused panels quiet during typing, shortcuts and global arrow hotkeys", () => {
  const { emit, origin, dispose } = setup();
  emit("pointerdown"); emit("focusin");
  for (const props of [{key:"q"},{key:" "},{key:"ArrowRight"},{key:"z",metaKey:true}]) {
    emit("keydown", props);
    expect(origin()).toBe("pointer");
  }
  dispose();
});
it("reveals Tab and Shift+Tab navigation and clears it on the next pointer action", () => {
  const { emit, origin, dispose } = setup();
  for (const shiftKey of [false,true]) {
    emit("pointerdown"); emit("keydown", {key:"Tab",shiftKey});
    expect(origin()).toBe("keyboard");
    emit("focusin"); expect(origin()).toBe("keyboard");
  }
  emit("pointerdown"); expect(origin()).toBe("pointer");
  dispose();
});
it("preserves keyboard focus on composite widgets even when arrow keys do not move DOM focus", () => {
  const { emit, origin, closest, dispose } = setup();
  closest.mockReturnValue({});
  emit("pointerdown"); emit("keydown", {key:"ArrowRight"});
  expect(origin()).toBe("keyboard");
  dispose();
});
it("distinguishes pointer auto-focus from keyboard opening or dismissing a portal", () => {
  const { emit, origin, dispose } = setup();
  emit("pointerdown"); emit("focusin"); expect(origin()).toBe("pointer");
  emit("keydown", {key:"Escape"}); emit("focusin"); expect(origin()).toBe("keyboard");
  emit("pointerdown"); emit("focusin"); expect(origin()).toBe("pointer");
  emit("keydown", {key:"k",metaKey:true}); emit("focusin"); expect(origin()).toBe("keyboard");
  dispose();
});
it("does not mistake IME composition or modifier-only keys for navigation", () => {
  const { emit, origin, dispose } = setup();
  emit("pointerdown");
  emit("keydown", {key:"ArrowDown",isComposing:true}); emit("focusin");
  expect(origin()).toBe("pointer");
  emit("keydown", {key:"Shift"}); emit("focusin"); expect(origin()).toBe("pointer");
  dispose();
});
it("removes every listener on disposal so hot reload does not duplicate handling", () => {
  const { emit, origin, dispose } = setup();
  dispose(); emit("pointerdown"); emit("keydown", {key:"Tab"}); emit("focusin");
  expect(origin()).toBeUndefined();
});
