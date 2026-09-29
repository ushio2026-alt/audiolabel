import { ScrollArea } from "./scroll-area";
import { IconButton } from "./controls";
import { ArrowUp, LocateFixed } from "lucide-react";
import { t } from "../../lib/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";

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
  empty,
}: {
  items: T[];
  rowHeight: number;
  label: string;
  itemKey: (item: T) => string;
  render: (item: T, index: number) => ReactNode;
  activeIndex?: number;
  minWidth?: number;
  header?: ReactNode;
  backToTop?: boolean;
  recent?: { index: number; disabled: boolean; onJump: () => void };
  empty?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(400);
  useEffect(() => {
    const element = host.current!;
    const observer = new ResizeObserver(([entry]) =>
      setHeight(entry.contentRect.height),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = host.current!;
    if (activeIndex < 0) return;
    const y = activeIndex * rowHeight;
    if (y < element.scrollTop) element.scrollTop = y;
    else if (y + rowHeight > element.scrollTop + element.clientHeight)
      element.scrollTop = y + rowHeight - element.clientHeight;
  }, [activeIndex, rowHeight]);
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
            {recent && (
              <IconButton
                label={t("跳转到最近标注的文件")}
                disabled={recent.disabled}
                onClick={() => {
                  if (recent.index >= 0)
                    host.current?.scrollTo({
                      top: Math.max(
                        0,
                        recent.index * rowHeight - height / 2 + rowHeight,
                      ),
                      behavior: "instant",
                    });
                  recent.onJump();
                }}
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
        <div style={{ height: items.length * rowHeight, position: "relative" }}>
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
              {render(item, start + i)}
            </div>
          ))}
        </div>
      </div>
    </ScrollArea>
  );
}
