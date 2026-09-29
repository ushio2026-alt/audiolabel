// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { CollapsiblePanel, ResizablePanel, ResizablePanelGroup, ResizableHandle, usePanelRef } from "./resizable";
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove();
  delete document.documentElement.dataset.reducedMotion;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});
function render(open: boolean, keepMounted = false) {
  act(() => root.render(<StrictMode><ResizablePanelGroup id="test-group" orientation="horizontal">
    <CollapsiblePanel id="side" open={open} keepMounted={keepMounted} defaultSize="25%" minSize="10%"><button>Panel action</button></CollapsiblePanel>
    <ResizablePanel id="main">Editor</ResizablePanel>
  </ResizablePanelGroup></StrictMode>));
}
it("mounts in StrictMode without imperative access before the Group is registered", () => {
  render(true);
  expect(host.querySelector('[data-panel-motion]')).toBeNull();
  expect(host.querySelector("button")).not.toBeNull();
});
it("hides focusable content immediately, releases it after exit, and supports rapid reversal", () => {
  render(true); host.querySelector("button")!.focus();
  render(false);
  expect(host.querySelector('.panel-motion-content')?.hasAttribute("inert")).toBe(true);
  expect(document.activeElement?.id).toBe("test-group");
  expect(host.querySelector("button")).not.toBeNull();
  render(true);
  act(() => vi.advanceTimersByTime(250));
  expect(host.querySelector('.panel-motion-content')?.hasAttribute("inert")).toBe(false);
  expect(host.querySelector("button")).not.toBeNull();
  render(false); act(() => vi.advanceTimersByTime(250));
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector('[data-panel-motion]')).toBeNull();
});
it("starts collapsed without animation and preserves explicitly retained content", () => {
  render(false, true);
  expect(host.querySelector('[data-panel-motion]')).toBeNull();
  expect(host.querySelector("button")).not.toBeNull();
  expect(host.querySelector('.panel-motion-content')?.getAttribute("aria-hidden")).toBe("true");
});
it("skips both animation and delayed unmount with reduced motion", () => {
  document.documentElement.dataset.reducedMotion = "true";
  render(true); render(false);
  expect(host.querySelector('[data-panel-motion]')).toBeNull();
  expect(host.querySelector("button")).toBeNull();
});

it.each([
  ["left", false], ["left", true], ["right", true], ["bottom", true],
] as const)("restores resized %s panel (default size changes: %s)", (position, changeDefault) => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
  let panel: ReturnType<typeof usePanelRef> = { current: null };
  function Workspace({ open, width }: { open: boolean; width: string }) {
    panel = usePanelRef();
    return <ResizablePanelGroup id="workspace" orientation={position === "bottom" ? "vertical" : "horizontal"}>
      {position !== "left" && <ResizablePanel id="editor">Editor</ResizablePanel>}
      {position !== "left" && open && <ResizableHandle />}
      <CollapsiblePanel id="files" panelRef={panel} open={open} defaultSize={width} minSize="10%">Files</CollapsiblePanel>
      {position === "left" && open && <ResizableHandle />}
      {position === "left" && <ResizablePanel id="editor">Editor</ResizablePanel>}
    </ResizablePanelGroup>;
  }
  act(() => root.render(<Workspace open width="25%" />));
  act(() => panel.current!.resize("35%"));
  expect(panel.current!.getSize().asPercentage).toBe(35);
  act(() => root.render(<Workspace open={false} width={changeDefault ? "35%" : "25%"} />));
  act(() => vi.advanceTimersByTime(250));
  expect(panel.current!.isCollapsed()).toBe(true);
  act(() => root.render(<Workspace open width={changeDefault ? "35%" : "25%"} />));
  act(() => vi.advanceTimersByTime(250));
  expect(panel.current!.getSize().asPercentage).toBe(35);
  act(() => root.render(<Workspace open={false} width="35%" />));
  act(() => root.render(<Workspace open width="35%" />));
  expect(panel.current!.getSize().asPercentage).toBe(35);
});

it("uses the current requested size on first opening an initially closed panel", () => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1000);
  let panel: ReturnType<typeof usePanelRef> = { current: null };
  function Workspace({ open, width }: { open: boolean; width: string }) {
    panel = usePanelRef();
    return <ResizablePanelGroup id="workspace" orientation="horizontal">
      <CollapsiblePanel id="files" panelRef={panel} open={open} defaultSize={width} minSize="10%">Files</CollapsiblePanel>
      <ResizablePanel id="editor">Editor</ResizablePanel>
    </ResizablePanelGroup>;
  }
  act(() => root.render(<Workspace open={false} width="25%" />));
  expect(panel.current!.isCollapsed()).toBe(true);
  act(() => root.render(<Workspace open width="30%" />));
  expect(panel.current!.getSize().asPercentage).toBe(30);
  act(() => root.render(<Workspace open={false} width="30%" />));
  // Explicit reset also works while collapsed, before the titlebar opens it.
  act(() => panel.current!.resize("25%"));
  act(() => root.render(<Workspace open width="30%" />));
  expect(panel.current!.getSize().asPercentage).toBe(25);
});
