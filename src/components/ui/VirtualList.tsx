import { ScrollArea } from "./scroll-area";
import { IconButton } from "./controls";
import { ArrowUp, FileAudio2, LocateFixed } from "lucide-react";
import { t } from "../../lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type ListJump = { disabled: boolean; onJump: (reveal: (index: number) => void) => void };

/** Fixed row geometry bounds DOM work independently of dataset size. */
export function VirtualList<T>({
  items,
  rowHeight,
  label,
  itemKey,
  render,
  activeIndex = -1,
  minWidth,
  header,
  backToTop = false,
  recent,
  currentFile,
  empty,
}: {
  items: T[];
  rowHeight: number;
  label: string;
  itemKey: (item: T) => string;
  render: (item: T, index: number, revealFollowing: (count: number) => void) => ReactNode;
  activeIndex?: number;
  minWidth?: number;
  header?: ReactNode;
  backToTop?: boolean;
  recent?: ListJump;
  currentFile?: ListJump;
  empty?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(400);
  const activeKey = items[activeIndex] === undefined ? undefined : itemKey(items[activeIndex]);
  useEffect(() => {
    const element = host.current!;
    const observer = new ResizeObserver(([entry]) =>
      setHeight(entry.contentRect.height),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = host.current!;
    if (activeIndex < 0 || activeKey === undefined || !rows.current || !element.clientHeight) return;
    // Rows start after the sticky header; that header also occludes the viewport top.
    const inset = rows.current.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    const y = inset + activeIndex * rowHeight;
    if (y < element.scrollTop + inset || y + rowHeight > element.scrollTop + element.clientHeight) {
      // Reveal only when clipped; leave half a page of context for subsequent files.
      element.scrollTop = Math.max(0, Math.min(
        element.scrollHeight - element.clientHeight,
        y + rowHeight / 2 - inset - (element.clientHeight - inset) / 2,
      ));
      setTop(Math.floor(element.scrollTop / rowHeight) * rowHeight);
    }
  }, [activeIndex, activeKey, rowHeight, height]);
  function revealIndex(index: number) {
    if (index >= 0) host.current?.scrollTo({ top: Math.max(0, index * rowHeight - height / 2 + rowHeight), behavior: "instant" });
  }
  function revealFollowing(index: number, count: number) {
    const viewport = host.current;
    if (!viewport || !rows.current || count <= 0) return;
    const rowsTop = rows.current.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    const rowBottom = rowsTop + (index + 1) * rowHeight;
    const headerHeight = rowsTop + viewport.scrollTop;
    const context = Math.min(count * rowHeight, Math.max(0, (viewport.clientHeight - headerHeight - rowHeight) / 2));
    const delta = rowBottom + context - viewport.clientHeight;
    if (delta > 0) {
      viewport.scrollTop = Math.min(viewport.scrollHeight - viewport.clientHeight, viewport.scrollTop + delta);
      setTop(Math.floor(viewport.scrollTop / rowHeight) * rowHeight);
    }
  }
  const start = Math.max(
    0,
    Math.min(
      Math.floor(top / rowHeight) - 4,
      Math.max(0, items.length - Math.ceil(height / rowHeight)),
    ),
  );
  const end = Math.min(items.length, start + Math.ceil(height / rowHeight) + 8);
  return (
    <ScrollArea
      className="virtual-list"
      viewportRef={host}
      role="list"
      aria-label={label}
      onScroll={(e) =>
        setTop(Math.floor(e.currentTarget.scrollTop / rowHeight) * rowHeight)
      }
      overlay={
        backToTop ? (
          <div
            className="list-navigation"
            role="group"
            aria-label={t("文件列表定位")}
          >
            {currentFile && (
              <IconButton label={t("定位当前查看的文件")} disabled={currentFile.disabled}
                onClick={() => currentFile.onJump(revealIndex)}>
                <FileAudio2 size={16} />
              </IconButton>
            )}
            {recent && (
              <IconButton
                label={t("跳转到最近标注的文件")}
                disabled={recent.disabled}
                onClick={() => recent.onJump(revealIndex)}
              >
                <LocateFixed size={16} />
              </IconButton>
            )}
            {top > Math.max(400, height) && (
              <IconButton
                label={t("回到顶部")}
                onClick={() =>
                  host.current?.scrollTo({ top: 0, behavior: "instant" })
                }
              >
                <ArrowUp size={16} />
              </IconButton>
            )}
          </div>
        ) : undefined
      }
    >
      <div style={{ minWidth, width: "100%" }}>
        {header}
        {!items.length && empty}
        <div ref={rows} className="virtual-list-rows" style={{ height: items.length * rowHeight, position: "relative" }}>
          {items.slice(start, end).map((item, i) => (
            <div
              key={itemKey(item)}
              role="listitem"
              aria-posinset={start + i + 1}
              aria-setsize={items.length}
              style={{
                position: "absolute",
                top: (start + i) * rowHeight,
                height: rowHeight,
                left: 0,
                right: 0,
              }}
            >
              {render(item, start + i, count => revealFollowing(start + i, count))}
            </div>
          ))}
        </div>
      </div>
    </ScrollArea>
  );
}
