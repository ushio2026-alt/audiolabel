// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyboardActions, ShortcutProvider } from "./ShortcutContext";
import { actions } from "./actions";
import { normalizeBinding, type Bindings } from "./shortcuts";
import { nativeAccelerator, sequenceChords } from "./native-accelerators";
import { ReferenceLines } from "../timeline/reference-lines";
import macos from "../../../config/shortcuts/macos.json";
import windows from "../../../config/shortcuts/windows.json";
import linux from "../../../config/shortcuts/linux.json";

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function key(binding: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) {
  const parts = binding.split("+");
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: parts.at(-1),
    ctrlKey: parts.includes("Control"), metaKey: parts.includes("Meta"), altKey: parts.includes("Alt"), shiftKey: parts.includes("Shift"), ...extra });
  act(() => { target.dispatchEvent(e); }); return e;
}
function mount(bindings: Bindings, options: { blocked?: boolean; disabled?: boolean; scope?: string } = {}) {
  const called: string[] = [];
  const items = Object.keys(bindings).map((id) => ({ id: id as keyof Bindings, label: id, action: () => called.push(id), disabled: options.disabled }));
  act(() => root.render(<ShortcutProvider bindings={bindings}><KeyboardActions items={items} blocked={options.blocked ?? false} scope={options.scope}/></ShortcutProvider>));
  return called;
}
it("keeps custom arrow bindings, sequences, IME and editable controls ahead of selection nudging", () => {
  const nudge = vi.fn(() => true), command = vi.fn();
  const bindings = { ...macos.bindings, play: "Shift+ArrowLeft", stop: "KeyG ArrowRight", rewind: "ArrowLeft KeyW" };
  act(() => root.render(<ShortcutProvider bindings={bindings}><KeyboardActions blocked={false} onSelectionArrow={nudge}
    items={[{ id: "play", label: "Play", action: command }, { id: "stop", label: "Stop", action: command },
      { id: "rewind", label: "Rewind", action: command }]} /></ShortcutProvider>));
  key("Shift+ArrowLeft");
  key("KeyG"); key("ArrowRight");
  key("ArrowLeft"); key("KeyW");
  expect(command).toHaveBeenCalledTimes(3);
  const input = document.createElement("input"); host.append(input);
  key("ArrowRight", input);
  key("ArrowRight", document.body, { isComposing: true });
  key("Alt+ArrowRight");
  expect(nudge).not.toHaveBeenCalled();
  key("Shift+ArrowRight");
  expect(nudge).toHaveBeenCalledWith(1, 1);
});
for (const [platform, defaults] of Object.entries({ macos, windows, linux })) {
  describe(`${platform}: all configured actions through the real keyboard listener`, () => {
    it("has one explicit default for every action and no collisions", () => {
      expect(Object.keys(defaults.bindings).sort()).toEqual(actions.map(a => a.id).sort());
      const normalized = Object.values(defaults.bindings).filter(Boolean).map(normalizeBinding);
      expect(normalized).not.toContain(null); expect(new Set(normalized).size).toBe(normalized.length);
      for (const binding of normalized) for (const other of normalized) {
        if (binding !== other) expect(other?.startsWith(`${binding} `)).toBe(false);
      }
    });
    it.each(Object.entries(defaults.bindings))("%s dispatches exactly once, and never while disabled", (id, binding) => {
      const calls = mount(defaults.bindings);
      if (!binding) { expect(calls).toEqual([]); return; }
      for (const chord of binding.split(" ")) key(chord);
      expect(calls).toEqual([id]);
      const disabled = mount(defaults.bindings, { disabled: true });
      for (const chord of binding.split(" ")) key(chord);
      expect(disabled).toEqual([]);
    });
    it("leaves unmodified and Option/Shift-only keys in WebView ownership", () => {
      const steps = sequenceChords(Object.values(defaults.bindings));
      for (const binding of Object.values(defaults.bindings).filter(Boolean)) {
        if (!/(Control|Meta)\+/.test(binding)) expect(nativeAccelerator(binding, steps), binding).toBeUndefined();
      }
    });
  });
}
it("D arms placement through desktop dispatch and the clear shortcut clears actual reference state", () => {
  const references = new ReferenceLines();
  const bindings = macos.bindings;
  act(() => root.render(<ShortcutProvider bindings={bindings}><KeyboardActions blocked={false} items={[
    { id: "addDivider", label: "Add", action: references.arm },
    { id: "clearDividers", label: "Clear", action: references.clear },
  ]}/></ShortcutProvider>));
  key(bindings.addDivider); expect(references.getSnapshot().armed).toBe(true);
  references.place(1, 5, 16000); expect(references.getSnapshot().lines).toHaveLength(1);
  expect(bindings.clearDividers).not.toBe(""); key(bindings.clearDividers);
  expect(references.getSnapshot()).toEqual({ armed: false, lines: [] });
});
it("does not run commands from text fields, menus, IME, repeat or blocked state", () => {
  const calls = mount(macos.bindings);
  for (const html of ['<input>', '<textarea></textarea>', '<select></select>', '<div contenteditable="true"></div>', '<div role="combobox"></div>', '<div role="slider"></div>', '<div role="menu"><button></button></div>', '<div role="dialog"><button></button></div>', '<button data-shortcut-recorder></button>']) {
    const outer = document.createElement('div'); outer.innerHTML = html; document.body.append(outer);
    key('KeyD', outer.querySelector('button') ?? outer.firstElementChild!); outer.remove();
  }
  key('KeyD', document.body, { isComposing: true }); key('KeyD', document.body, { repeat: true });
  expect(calls).toEqual([]);
  const blocked = mount(macos.bindings, { blocked: true }); key('KeyD'); expect(blocked).toEqual([]);
});
it("runs a four-step custom action only after completion; resets on focus, pointer and timeout", () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const calls = mount({ ...macos.bindings, 'quick:test': 'KeyQ KeyW KeyI KeyJ' });
  for (const chord of ['KeyQ', 'KeyW', 'KeyI']) key(chord); expect(calls).toEqual([]);
  key('KeyJ'); expect(calls).toEqual(['quick:test']); calls.length = 0;
  for (const event of ['focusin', 'pointerdown', 'blur']) {
    key('KeyQ'); act(() => window.dispatchEvent(new Event(event))); key('KeyW'); key('KeyI'); key('KeyJ'); expect(calls).toEqual([]);
  }
  key('KeyQ'); vi.advanceTimersByTime(1501); key('KeyW'); key('KeyI'); key('KeyJ'); expect(calls).toEqual([]);
  key('KeyQ'); key('Escape'); key('KeyW'); key('KeyI'); key('KeyJ'); expect(calls).toEqual([]);
});
it("honors template-local scope and removes listeners when unmounted", () => {
  const calls = mount(macos.bindings, { scope: '.template-dialog' });
  key(macos.bindings.saveTemplate); expect(calls).toEqual([]);
  const dialog = document.createElement('div'); dialog.setAttribute('role','dialog'); dialog.className='template-dialog'; dialog.innerHTML='<input>'; document.body.append(dialog);
  key(macos.bindings.saveTemplate, dialog.firstElementChild!); expect(calls).toEqual(['saveTemplate']);
  dialog.remove(); act(() => root.render(null)); key('KeyD'); expect(calls).toEqual(['saveTemplate']);
});
it('applies rebinding and explicit clearing without retaining an old listener', () => {
  const old = mount(macos.bindings);
  const next = mount({ ...macos.bindings, addDivider: 'KeyQ KeyW', clearDividers: '' });
  key('KeyD'); key('Shift+KeyD'); expect(old).toEqual([]); expect(next).toEqual([]);
  key('KeyQ'); key('KeyW'); expect(next).toEqual(['addDivider']);
});
it('preserves ordinary button Enter and Space activation instead of dispatching workbench commands', () => {
  const calls = mount({ ...macos.bindings, addDivider: 'Enter' });
  const button = document.createElement('button'); document.body.append(button);
  expect(key('Enter', button).defaultPrevented).toBe(false);
  expect(key('Space', button).defaultPrevented).toBe(false);
  expect(calls).toEqual([]);
  key('Shift+Space', button); expect(calls).toEqual(['pause']);
  button.remove();
});

it("completes a sequence across workbench renders using the latest enabled action", () => {
  const bindings = { ...macos.bindings, analysisTools: "Control+Shift+KeyJ KeyW Alt+KeyJ" };
  const first = mount(bindings);
  key("Control+Shift+KeyJ");
  key("KeyW");
  const current = mount({ ...bindings });
  key("Alt+KeyJ");
  expect(first).toEqual([]);
  expect(current).toEqual(["analysisTools"]);
});

it("uses the Mac backward-delete key to request annotation deletion outside an editor", () => {
  const calls = mount(macos.bindings);
  const input = document.createElement("input");
  host.append(input);
  key("Backspace", input);
  expect(calls).toEqual([]);
  key("Backspace");
  expect(calls).toEqual(["delete"]);
});

it("allows a plain second step after a template shortcut prefix in a text field", () => {
  const calls = mount({ ...macos.bindings, saveTemplate: "Meta+KeyJ KeyW" }, { scope: ".template-dialog" });
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.className = "template-dialog";
  const input = dialog.appendChild(document.createElement("input"));
  host.append(dialog);
  key("Meta+KeyJ", input);
  expect(key("KeyD", input).defaultPrevented).toBe(false);
  expect(calls).toEqual([]);
  key("Meta+KeyJ", input);
  expect(key("KeyW", input).defaultPrevented).toBe(true);
  expect(calls).toEqual(["saveTemplate"]);
});
