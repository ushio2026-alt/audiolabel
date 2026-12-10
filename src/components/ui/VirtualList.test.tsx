// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VirtualList } from "./VirtualList";

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const files = Array.from({ length: 100 }, (_, i) => `file-${i}`);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2828);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.classList.contains("virtual-list-rows") ? 28 - (host.querySelector('[role="list"]')?.scrollTop ?? 0) : 0;
    return { top, bottom: top + 280, left: 0, right: 300, width: 300, height: 280, x: 0, y: top, toJSON() {} };
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function render(index: number, items = files) {
  act(() => root.render(<VirtualList items={items} rowHeight={28} label="Files" itemKey={f => f} activeIndex={index}
    header={<div>Header</div>} render={f => <button>{f}</button>} />));
  return host.querySelector<HTMLElement>('[role="list"]')!;
}
it("reveals the next active row beneath a sticky header at the viewport midpoint", () => {
  const viewport = render(8); viewport.scrollLeft = 90;
  render(9);
  expect(viewport.scrollTop).toBe(140);
  expect(viewport.scrollLeft).toBe(90);
  expect(host.textContent).toContain("file-9");
});
it("leaves visible rows and manual browsing alone through unrelated rerenders", () => {
  const viewport = render(5); render(6);
  expect(viewport.scrollTop).toBe(0);
  viewport.scrollTop = 1000;
  act(() => viewport.dispatchEvent(new Event("scroll")));
  render(6, [...files]);
  expect(viewport.scrollTop).toBe(1000);
});
it("reveals an active row hidden under the header and clamps at either end", () => {
  const viewport = render(30);
  viewport.scrollTop = 28;
  render(0); expect(viewport.scrollTop).toBe(0);
  render(99); expect(viewport.scrollTop).toBe(2548);
});
it("handles a different active file at the same filtered index without resetting filters", () => {
  const viewport = render(9);
  viewport.scrollTop = 0;
  render(9, files.map(f => `other-${f}`));
  expect(viewport.scrollTop).toBe(140);
  viewport.scrollTop = 500;
  render(-1, []); expect(viewport.scrollTop).toBe(500);
});
it("reveals the configured number of following rows only on activation", () => {
  function list(context: number) {
    act(() => root.render(<VirtualList items={files} rowHeight={28} label="Files" itemKey={f => f}
      header={<div>Header</div>} render={(f, _, reveal) => <button onClick={() => reveal(context)}>{f}</button>} />));
  }
  const click = (index: number) => act(() => host.querySelectorAll<HTMLButtonElement>('[role="listitem"] button')[index].click());
  list(3);
  const viewport = host.querySelector<HTMLElement>('[role="list"]')!;
  viewport.scrollLeft = 45;
  click(1); expect(viewport.scrollTop).toBe(0);
  list(0); click(8); expect(viewport.scrollTop).toBe(0);
  list(3); click(8); expect(viewport.scrollTop).toBe(84);
  expect(viewport.scrollLeft).toBe(45);
});
