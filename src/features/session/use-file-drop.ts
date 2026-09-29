import { useEffect, useRef, useState, type RefObject } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { t } from "../../lib/i18n";
import { native, errorText } from "../../lib/desktop";

/** Native paths (including directories) enter the same transaction as the file picker. */
export function useFileDrop(
  target: RefObject<HTMLElement | null>,
  enabled: boolean,
  onDrop: (paths: string[]) => Promise<void>,
  onError: (message: string) => void,
) {
  const [hovering, setHovering] = useState(false);
  const current = useRef({ enabled, onDrop, onError });
  current.current = { enabled, onDrop, onError };
  useEffect(() => {
    if (!enabled) setHovering(false);
  }, [enabled]);
  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let externalFiles = false;
    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (disposed) return;
        if (payload.type === "leave" ||
          (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]'))) {
          externalFiles = false;
          setHovering(false);
          return;
        }
        if (payload.type === "enter") externalFiles = payload.paths.some(Boolean);
        if (payload.type === "over" && !externalFiles ||
          payload.type === "enter" && !externalFiles ||
          payload.type === "drop" && !payload.paths.some(Boolean)) {
          setHovering(false);
          return;
        }
        const rect = target.current?.getBoundingClientRect();
        const { x, y } = payload.position.toLogical(window.devicePixelRatio);
        const inside = !!rect && rect.width > 0 && rect.height > 0 &&
          x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
        setHovering(payload.type !== "drop" && inside && current.current.enabled);
        if (payload.type !== "drop" || !inside) return;
        if (!current.current.enabled) {
          current.current.onError(t("请先完成当前操作或保存、取消标注草稿，再拖入文件"));
          return;
        }
        const paths = [...new Set(payload.paths)].filter(Boolean);
        if (paths.length) {
          void current.current.onDrop(paths).catch((error) =>
            current.current.onError(errorText(error)),
          );
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((error) => {
        if (!disposed) current.current.onError(errorText(error));
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [target]);
  return hovering;
}
