// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "../../App";

it("repaints the actual workspace waveform with the current theme on both toggle directions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 300));
  const styleProto = Object.getPrototypeOf(document.createElement("div").style);
  const left = Object.getOwnPropertyDescriptor(styleProto, "left")!;
  Object.defineProperty(styleProto, "left", { configurable: true, get: left.get,
    set(value) { try { left.set!.call(this, value); } catch { /* jsdom does not parse the playhead calc. */ } } });
  const computedStyle = window.getComputedStyle.bind(window);
  // jsdom has no Canvas/CSS-variable inheritance. Resolve the token from the real
  // root attribute at the instant the real AudioCanvas asks for its paint color.
  vi.stubGlobal("getComputedStyle", (element: Element) => {
    const style = computedStyle(element);
    if (!(element instanceof HTMLCanvasElement)) return style;
    const property = style.getPropertyValue.bind(style);
    style.getPropertyValue = name => name === "--wave-background"
      ? document.documentElement.dataset.theme === "dark" ? "#14181e" : "#f8fafc"
      : property(name);
    return style;
  });
  const backgrounds = new WeakMap<HTMLCanvasElement, string>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this;
    if (!canvas.classList.contains("audio-canvas")) return null;
    return {
      fillStyle: "", strokeStyle: "", setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      fillRect(this: { fillStyle: string }) { backgrounds.set(canvas, this.fillStyle); },
    } as unknown as CanvasRenderingContext2D;
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (name: string) => Array.from(host.querySelectorAll("button"))
    .find(b => b.getAttribute("aria-label") === name || b.textContent === name)!;
  try {
    await act(async () => root.render(<App />));
    await act(async () => button("加载演示工作区").click());
    const canvas = () => host.querySelector<HTMLCanvasElement>("canvas.audio-canvas")!;
    expect(backgrounds.get(canvas())).toBe("#14181e");
    for (let i = 0; i < 2; i++) {
      await act(async () => button("切换浅色主题").click());
      expect.soft(document.documentElement.dataset.theme).toBe("light");
      expect.soft(backgrounds.get(canvas())).toBe("#f8fafc");
      await act(async () => button("切换深色主题").click());
      expect.soft(document.documentElement.dataset.theme).toBe("dark");
      expect.soft(backgrounds.get(canvas())).toBe("#14181e");
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Object.defineProperty(styleProto, "left", left);
    delete document.documentElement.dataset.theme;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
// Full App mount plus four theme changes can exceed 20s on shared CI runners.
}, 60000);
