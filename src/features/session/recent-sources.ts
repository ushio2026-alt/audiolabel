import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText, native } from "../../lib/desktop";
import type { FileItem } from "../../lib/contracts";

export type RecentSource = {
  kind: "file" | "directory";
  name: string;
  path: string;
};

function prependRecent(items: RecentSource[], source: RecentSource) {
  const same = items.filter(item => item.kind === source.kind && item.path !== source.path).slice(0, 19);
  return [source, ...items.filter(item => item.kind !== source.kind).slice(0, 20), ...same];
}
/** History arrives newest first; each menu group has its own display budget. */
export function groupRecentSources(sources: readonly RecentSource[]) {
  return {
    directories: sources.filter((source) => source.kind === "directory").slice(0, 6),
    files: sources.filter((source) => source.kind === "file").slice(0, 6),
  };
}

/** Synchronizes the Rust-owned history; preview history is limited to this page. */
export function useRecentSources(
  active: FileItem | undefined,
  onError: (error: string) => void,
) {
  const [recent, setRecent] = useState<RecentSource[]>([]);
  const serial = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      serial.current++;
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!native) return;
    const request = ++serial.current;
    try {
      const sources = await invoke<RecentSource[]>("recent_sources");
      if (mounted.current && request === serial.current) setRecent(sources);
    } catch (error) {
      if (mounted.current && request === serial.current)
        onError(errorText(error));
    }
  }, [onError]);
  useEffect(() => {
    if (native) void refresh();
    else if (active)
      setRecent(items => prependRecent(items, { kind: "file", name: active.name, path: active.path }));
  }, [active?.id, refresh]);
  useEffect(() => {
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [refresh]);
  const rememberDirectory = useCallback(async (path: string, name: string) => {
    if (native) {
      await invoke("record_recent_directory", { path });
      // Read after the write: an active-file refresh in flight must not hide it.
      await refresh();
    } else {
      setRecent(items => prependRecent(items, { kind: "directory", path, name }));
    }
  }, [refresh]);
  const clear = useCallback(async () => {
    const request = ++serial.current;
    try {
      if (native) await invoke("clear_recent_sources");
      if (mounted.current && request === serial.current) setRecent([]);
    } catch (error) {
      if (mounted.current && request === serial.current)
        onError(errorText(error));
    }
  }, [onError]);
  return { recent, rememberDirectory, clear, refresh };
}
