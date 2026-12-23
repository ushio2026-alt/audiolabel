// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { assert, expect, it, vi } from "vitest";
import App from "../../App";
import { readFileSync } from "node:fs";
import { client } from "../../lib/desktop";
import { defaults, makeRow } from "../../lib/annotation";

it.each(["dialog-focus", "manual-full", "selection-arrows", "seek-arrows", "annotation-arrows", "annotation-cycle", "edit", "multichannel-edit", "channel-toggle", "repeat-click-enabled", "mono-toggle", "reselect", "reselect-cancel", "reselect-blur"])("handles annotation time editing and fresh selections: %s", async mode => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const captures = new Set<number>();
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++frameId, fn); return frameId; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const draw = () => { const ready = [...frames.values()]; frames.clear(); ready.forEach(fn => fn(0)); };
  const proto = HTMLElement.prototype;
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ scrollIntoView() {}, scrollTo() {},
    setPointerCapture(id: number) { captures.add(id); },
    hasPointerCapture(id: number) { return captures.has(id); },
    releasePointerCapture(id: number) { captures.delete(id); },
  })) { originals.set(name, Object.getOwnPropertyDescriptor(proto, name)); Object.defineProperty(proto, name, { configurable: true, value }); }
  const styleProto = Object.getPrototypeOf(document.createElement("div").style);
  const left = Object.getOwnPropertyDescriptor(styleProto, "left")!;
  Object.defineProperty(styleProto, "left", { configurable: true, get: left.get, set(value) { try { left.set!.call(this, value); } catch { /* jsdom CSS calc limitation */ } } });
  let status = { playing: false, position: 0, error: null };
  const play = vi.spyOn(client, "play").mockImplementation(async (_id, start) => { status = { ...status, playing: true, position: start }; });
  vi.spyOn(client, "stop").mockImplementation(async () => { status = { ...status, playing: false }; });
  vi.spyOn(client, "playback").mockImplementation(async () => ({ ...status }));
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
  const pointer = (target: Element, type: string, x: number) => {
    const e = new MouseEvent(type, { bubbles:true, clientX:x, clientY:100, button:0 });
    Object.defineProperty(e, "pointerId", { value:1 }); target.dispatchEvent(e);
  };
  const boot = await client.bootstrap();
  if (mode === "seek-arrows" || mode === "selection-arrows") {
    vi.spyOn(client, "bootstrap").mockResolvedValue({
      ...boot, config: { ...boot.config, editor: { ...boot.config.editor, selectionArrowKeys: mode === "selection-arrows", boundaryStepMs: 5 } },
    });
  }
  if (mode === "repeat-click-enabled") {
    vi.spyOn(client, "bootstrap").mockResolvedValue({
      ...boot, config: { ...boot.config, annotation: { timePrecision: "milliseconds", ...boot.config.annotation, deselectOnRepeatClick: true } },
    });
  }
  const baseActivate = client.activateTemplate;
  client.activateTemplate = vi.fn(async () => ({ template: boot.template, bound: true }));
  const baseOpen = client.openAudio;
  let savedRows = [makeRow(boot.template, defaults(boot.template), 1, 2, 8, 16000)];
  if (mode === "annotation-cycle") savedRows = [4, 1, 1].map(start => makeRow(boot.template, defaults(boot.template), start, start + 1, 8, 16000));
  vi.spyOn(client, "openAudio").mockImplementation(async id => {
    const opened = await baseOpen(id);
    return {...opened, audio: {...opened.audio, ...(["multichannel-edit", "channel-toggle", "manual-full"].includes(mode) ? {channels: 4, channelPeaks: Array.from({length: 4}, () => opened.audio.peaks)} : {})}, document:{...opened.document!,rows:structuredClone(savedRows)}};
  });
  const save = vi.spyOn(client, "saveLabels").mockImplementation(async (_id, _revision, rows) => {
    savedRows = structuredClone(rows);
    return {document:{fields:Object.keys(rows[0]),rows:structuredClone(rows),revision:"saved"},warnings:[]};
  });
  try {
    await act(async () => root.render(<App />)); await settle();
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "加载演示工作区")!.click()); await settle();
    if (mode === "dialog-focus") {
      const style = document.createElement("style");
      style.textContent = ["styles/base", "features/workbench/workbench", "features/timeline/timeline"]
        .map(path => readFileSync(`src/${path}.css`, "utf8")).join("\n");
      host.append(style);
      document.documentElement.dataset.focusOrigin = "keyboard";
      try {
        for (const selector of ["#editor-panels", ".plot", "#workspace-panels"]) {
          const target = host.querySelector<HTMLElement>(selector)!;
          target.focus();
          expect(document.activeElement).toBe(target);
          expect(getComputedStyle(target).outline, selector).not.toContain("solid");
        }
        const edit = host.querySelector<HTMLButtonElement>('.annotations-panel tbody button')!;
        await act(async () => edit.focus());
        expect(document.activeElement).toBe(edit);
        expect(getComputedStyle(edit).outline).toContain("2px");
      } finally {
        delete document.documentElement.dataset.focusOrigin;
      }
      return;
    }
    if (mode.endsWith("-arrows")) {
      const press = async (key: string, shiftKey = false, repeat = false) => {
        const event = new KeyboardEvent("keydown", { key, code: key, shiftKey, repeat, bubbles: true, cancelable: true });
        await act(async () => { document.body.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(true);
      };
      const times = () => [...host.querySelectorAll("[data-annotation-boundary]")].map(el => Number(el.getAttribute("aria-valuenow")));
      const cursor = () => Number(host.querySelector(".time-ruler")!.getAttribute("aria-valuenow"));
      if (mode === "annotation-arrows") {
        await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位标注 1"]')!.click());
        await press("ArrowLeft");
        await press("ArrowRight", true);
        expect(times()).toEqual([0.999, 2.001]);
        expect(host.querySelector('[aria-label="调整标注时间"]')).toBeTruthy();
        expect(save).not.toHaveBeenCalled();
        await act(async () => host.querySelector('[data-annotation-boundary]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(times()).toEqual([1, 2]);
        return;
      }
      await press("ArrowRight");
      expect(cursor()).toBeCloseTo(0.8);
      const plot = host.querySelector(".plot-overlays")!;
      await act(async () => { pointer(plot, "pointerdown", 0); pointer(plot, "pointerup", 500); });
      expect(times()).toEqual([0, 5]);
      const initial = cursor();
      if (mode === "seek-arrows") {
        await press("ArrowRight");
        expect(times()).toEqual([0, 5]);
        expect(cursor()).toBeCloseTo(initial + 0.8);
        return;
      }
      await press("ArrowLeft");
      expect(cursor()).toBe(initial);
      expect(host.querySelector(".playhead")).toBeNull();
      await press("ArrowRight");
      await press("ArrowRight", false, true);
      await press("ArrowLeft", true);
      expect(times()).toEqual([0.01, 4.995]);
      expect(save).not.toHaveBeenCalled();
      return;
    }
    if (mode === "annotation-cycle") {
      const selectedRow = () => [...host.querySelectorAll(".annotation-dock tbody tr")].findIndex(row => row.getAttribute("data-selected") === "true");
      const step = async (code: "ArrowUp" | "ArrowDown", expected: number) => {
        await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: code, code, altKey: true, bubbles: true })));
        expect(selectedRow()).toBe(expected);
      };
      expect(selectedRow()).toBe(-1);
      await step("ArrowUp", 0);
      await step("ArrowDown", 1);
      await step("ArrowDown", 2);
      await step("ArrowDown", 0);
      await step("ArrowDown", 1);
      await step("ArrowUp", 0);
      return;
    }
    if (mode === "manual-full") {
      const lanes = host.querySelectorAll<HTMLElement>("[data-audio-channel]");
      lanes.forEach((lane, i) => vi.spyOn(lane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 75 * i, 800, 75)));
      const plot = host.querySelector(".plot-overlays")!;
      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>(".channel-select-all"));
      const full = () => buttons.map(button => button.getAttribute("aria-pressed") === "true");
      const none = [false, false, false, false], second = [false, true, false, false];
      expect(full()).toEqual(none);
      await act(async () => { pointer(plot, "pointerdown", 0); pointer(plot, "pointermove", 800); draw(); });
      expect(full()).toEqual(second);
      await act(async () => pointer(plot, "pointerup", 800));
      expect(full()).toEqual(second);
      expect(buttons[1].textContent).toBe("取消全选");
      await act(async () => buttons[2].click());
      expect(full()).toEqual([false, true, true, false]);
      await act(async () => buttons[2].click());
      expect(full()).toEqual(second);
      const edge = host.querySelector('[aria-label="调整选区终点"]')!;
      await act(async () => { pointer(edge, "pointerdown", 800); pointer(edge, "pointermove", 650); draw(); });
      expect(full()).toEqual(none);
      await act(async () => pointer(edge, "pointercancel", 650));
      expect(full()).toEqual(second);
      await act(async () => { pointer(edge, "pointerdown", 800); pointer(edge, "pointerup", 650); });
      expect(full()).toEqual(none);
      expect(buttons[1].textContent).toBe("全选");
      await act(async () => { pointer(edge, "pointerdown", 650); pointer(edge, "pointerup", 799); });
      expect(full()).toEqual(second);
      expect(host.querySelector<HTMLInputElement>('input[aria-label="选区终点"]')!.value).toBe("8.000");
      await act(async () => { pointer(edge, "pointerdown", 799); pointer(edge, "pointerup", 788); });
      expect(full()).toEqual(none);
      await act(async () => edge.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
      expect(full()).toEqual(second);
      await act(async () => buttons[1].click());
      expect(host.querySelector(".track-selection-layer")).toBeNull();
      await act(async () => { pointer(plot, "pointerdown", 800); pointer(plot, "pointerup", 0); });
      expect(full()).toEqual(second);
      return;
    }
    if (mode === "mono-toggle") {
      const full = host.querySelector<HTMLButtonElement>(".channel-select-all")!;
      expect(full.getAttribute("aria-pressed")).toBe("false");
      await act(async () => full.click());
      expect(full.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector<HTMLInputElement>('[aria-label="选区终点"]')!.value).toBe("8.000");
      await act(async () => full.click());
      expect(full.getAttribute("aria-pressed")).toBe("false");
      expect(host.querySelector(".ruler-selection")).toBeNull();
      expect(host.querySelector(".track-selection-layer")).toBeNull();
      return;
    }
    if (mode === "channel-toggle") {
      const channel = (n: number) => host.querySelector<HTMLButtonElement>(`[aria-label="选择通道 ${n}"]`)!;
      const selected = () => [1, 2, 3, 4].map(n => channel(n).getAttribute("aria-pressed") === "true");
      const all = () => host.querySelector<HTMLButtonElement>('.channel-actions button')!;
      expect(selected()).toEqual([true, true, true, true]);
      await act(async () => channel(1).click());
      expect(selected()).toEqual([false, true, true, true]);
      await act(async () => channel(2).click());
      expect(selected()).toEqual([false, false, true, true]);
      await act(async () => channel(1).click());
      expect(selected()).toEqual([true, false, true, true]);
      await act(async () => all().click());
      expect(selected()).toEqual([true, true, true, true]);
      expect(all().getAttribute("aria-pressed")).toBe("true");
      await act(async () => all().click());
      expect(selected()).toEqual([false, false, false, false]);
      expect(host.querySelector('.channel-summary')?.textContent).toContain('未选择通道');
      await act(async () => channel(2).click());
      expect(selected()).toEqual([false, true, false, false]);
      await act(async () => channel(4).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
      expect(selected()).toEqual([false, true, true, true]);
      const lanes = host.querySelectorAll<HTMLElement>("[data-audio-channel]");
      const style = document.createElement("style");
      style.textContent = readFileSync("src/features/timeline/timeline.css", "utf8");
      host.append(style);
      const expectTrackSelection = (left: string, width: string, active: number[] = []) => {
        expect(!!host.querySelector(".ruler-selection")).toBe(active.length > 0);
        expect(lanes).toHaveLength(4);
        for (const [index, lane] of lanes.entries()) {
          const inactive = !active.includes(index + 1);
          const fill = lane.querySelector<HTMLElement>(".time-selection");
          assert.isNotNull(fill);
          expect(fill.style.left).toBe(left);
          expect(fill.style.width).toBe(width);
          expect(fill.classList.contains("inactive-selection")).toBe(inactive);
          expect(getComputedStyle(fill).backgroundImage.includes("repeating-linear-gradient")).toBe(inactive);
          const edges = lane.querySelectorAll(".time-boundary");
          expect(edges).toHaveLength(2);
          for (const edge of edges) {
            expect(edge.hasAttribute("data-inactive")).toBe(inactive);
            if (inactive) expect(getComputedStyle(edge).borderLeftStyle).toBe("dashed");
          }
        }
      };
      const floating = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".channel-label .channel-select-all"));
      expect(floating()).toHaveLength(4);
      expect(floating().every(button => button.textContent === "全选")).toBe(true);
      await act(async () => floating()[0].click());
      expect(selected()).toEqual([true, false, false, false]);
      expect(floating()[0].textContent).toBe("取消全选");
      expectTrackSelection("0%", "100%", [1]);
      expect(host.querySelector<HTMLInputElement>('[aria-label="选区终点"]')!.value).toBe("8.000");
      await act(async () => floating()[2].click());
      expect(selected()).toEqual([true, false, true, false]);
      expectTrackSelection("0%", "100%", [1, 3]);
      await act(async () => floating()[2].click());
      expect(selected()).toEqual([true, false, false, false]);
      expectTrackSelection("0%", "100%", [1]);
      await act(async () => floating()[0].click());
      expect(host.querySelector(".track-selection-layer")).toBeNull();
      expect(host.querySelector(".ruler-selection")).toBeNull();
      await act(async () => floating()[0].click());
      lanes.forEach((lane, i) => vi.spyOn(lane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 75 * i, 800, 75)));
      const plot = host.querySelector(".plot-overlays")!;
      await act(async () => { pointer(plot, "pointerdown", 300); pointer(plot, "pointerup", 500); });
      expect(floating().every(button => button.getAttribute("aria-pressed") === "false")).toBe(true);
      expect(selected()).toEqual([false, true, false, false]);
      expect(host.querySelectorAll(".inactive-selection")).toHaveLength(3);
      expect(host.querySelector(".playhead")).toBeNull();
      await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true })));
      expect(play.mock.calls.at(-1)?.slice(1)).toEqual([3, 5, [1]]);
      expect(host.querySelector(".playhead")).toBeTruthy();
      await act(async () => channel(2).click());
      expectTrackSelection("37.5%", "25%");
      await act(async () => all().click());
      expect(host.querySelectorAll(".time-selection.inactive-selection")).toHaveLength(0);
      expect(host.querySelector(".ruler-selection")).toBeTruthy();
      await act(async () => all().click());
      expectTrackSelection("37.5%", "25%");
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位标注 1"]')!.click());
      expect(selected()).toEqual([true, true, true, true]);
      expect(host.querySelector<HTMLInputElement>('[aria-label="选区起点"]')!.value).toBe("1.000");
      await act(async () => host.querySelector<HTMLButtonElement>(".marker-label")!.click());
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位标注 1"]')!.click());
      expect(host.querySelector(".marker-label")!.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector<HTMLInputElement>('[aria-label="选区终点"]')!.value).toBe("2.000");
      await act(async () => all().click());
      expect(selected()).toEqual([false, false, false, false]);
      expect(host.querySelector(".marker-label")!.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector('[aria-label="拖动标注起点"]')).toBeTruthy();
      expectTrackSelection("12.5%", "12.5%");
      await act(async () => channel(2).click());
      expect(host.querySelectorAll(".inactive-selection")).toHaveLength(3);
      expect(host.querySelector(".ruler-selection")).toBeTruthy();
      expect(save).not.toHaveBeenCalled();
      return;
    }
    if (mode === "repeat-click-enabled") {
      const rowButton = host.querySelector<HTMLButtonElement>('[aria-label="定位标注 1"]')!;
      const label = host.querySelector<HTMLButtonElement>(".marker-label")!;
      await act(async () => rowButton.click());
      await act(async () => label.click());
      expect(rowButton.getAttribute("aria-pressed")).toBe("false");
      expect(host.querySelector(".ruler-selection")).toBeNull();
      await act(async () => label.click());
      expect(rowButton.getAttribute("aria-pressed")).toBe("true");
      await act(async () => rowButton.click());
      expect(label.getAttribute("aria-pressed")).toBe("false");
      expect(save).not.toHaveBeenCalled();
      return;
    }
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位标注 1"]')!.click());
    const edge = host.querySelector('[aria-label="拖动标注终点"]')!; expect(edge).toBeTruthy();
    expect(host.querySelector('.range-marker.selected')).toBeNull();
    if (mode !== "edit" && mode !== "multichannel-edit") {
      const plot = host.querySelector(".plot-overlays")!;
      await act(async () => pointer(plot, "pointerdown", 400));
      expect(host.querySelector('[aria-label="拖动标注终点"]')).toBeNull();
      await act(async () => { pointer(plot, "pointermove", 600); draw(); });
      expect(host.querySelector('[aria-label="拖动标注起点"]')).toBeNull();
      expect(host.querySelector('[aria-label="调整标注时间"]')).toBeNull();
      if (mode === "reselect") {
        await act(async () => pointer(plot, "pointerup", 600));
        expect(host.querySelector('[aria-label="拖动标注终点"]')).toBeNull();
        await act(async () => { pointer(plot, "pointerdown", 400); pointer(plot, "pointermove", 700); draw(); });
        expect(host.querySelector('[aria-label="拖动标注终点"]')).toBeNull();
        await act(async () => pointer(plot, "pointerup", 700));
        expect(host.querySelector<HTMLInputElement>('[aria-label="选区终点"]')!.value).toBe("7.000");
      } else {
        await act(async () => mode === "reselect-cancel" ? pointer(plot, "pointercancel", 600) : window.dispatchEvent(new Event("blur")));
        expect(host.querySelector('[aria-label="拖动标注终点"]')?.getAttribute("aria-valuenow")).toBe("2");
      }
      expect(save).not.toHaveBeenCalled();
      expect(savedRows[0].end_sec).toBe("2.000");
      return;
    }

    await act(async () => { pointer(edge,"pointerdown",200); pointer(edge,"pointermove",350); draw(); pointer(edge,"pointercancel",350); });
    expect(host.querySelector('[aria-label="调整标注时间"]')).toBeNull();
    expect(edge.getAttribute("aria-valuenow")).toBe("2");

    await act(async () => { pointer(edge,"pointerdown",200); pointer(edge,"pointermove",300); draw(); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => pointer(edge,"pointerup",300));
    expect(host.querySelector('[aria-label="调整标注时间"]')).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => edge.dispatchEvent(new KeyboardEvent("keydown", {key:" ",code:"Space",bubbles:true,cancelable:true})));
    expect(play.mock.calls.at(-1)?.slice(1,3)).toEqual([1,3]);
    const bar = host.querySelector('[aria-label="调整标注时间"]')!;
    expect(bar.closest('.plot-overlays .selection-actions')).toBeTruthy();
    expect(bar.textContent).toContain('1.000 – 3.000 s取消保存');
    expect(bar.closest('.editor-heading')).toBeNull();
    await act(async () => bar.querySelector<HTMLButtonElement>('[aria-label="保存时间"]')!.click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(savedRows[0].end_sec).toBe("3.000");
    expect(host.querySelector('[aria-label="调整标注时间"]')).toBeNull();
    expect(host.querySelector('[aria-label="拖动标注终点"]')?.getAttribute("aria-valuenow")).toBe("3");
    const savedEdge = host.querySelector('[aria-label="拖动标注终点"]')!;
    await act(async () => savedEdge.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",shiftKey:true,bubbles:true,cancelable:true})));
    expect(savedEdge.getAttribute("aria-valuenow")).toBe("3.01");
    await act(async () => savedEdge.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));
    expect(savedEdge.getAttribute("aria-valuenow")).toBe("3");
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => savedEdge.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",shiftKey:true,bubbles:true,cancelable:true})));
    save.mockRejectedValueOnce(new Error("磁盘空间不足"));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="保存时间"]')!.click());
    expect(savedRows[0].end_sec).toBe("3.000");
    expect(savedEdge.getAttribute("aria-valuenow")).toBe("3.01");
    expect(document.querySelector('.annotation-timing-details [role="alert"]')?.textContent).toContain("磁盘空间不足");
    expect(host.querySelector('.selection-actions [aria-label="时间保存失败，查看详情"]')).toBeTruthy();
    await act(async () => document.querySelector('.annotation-timing-details')!.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));
    expect(host.querySelector('[aria-label="调整标注时间"]')).toBeTruthy();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="取消时间修改"]')!.click());
    expect(host.querySelector('[aria-label="调整标注时间"]')).toBeNull();
    expect(savedEdge.getAttribute("aria-valuenow")).toBe("3");

  } finally {
    client.activateTemplate = baseActivate;
    await act(async () => root.unmount()); host.remove(); Object.defineProperty(styleProto, "left", left);
    for (const [name, descriptor] of originals) { if (descriptor) Object.defineProperty(proto, name, descriptor); else Reflect.deleteProperty(proto, name); }
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
}, 20000);
