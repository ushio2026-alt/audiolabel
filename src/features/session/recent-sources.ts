import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText, native } from "../../lib/desktop";
import type { FileItem } from "../../lib/contracts";

export type RecentSource = {
  kind: "file" | "directory";
  name: string;
  path: string;
};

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
      setRecent((items) =>
        [
          { kind: "file" as const, name: active.name, path: active.path },
          ...items.filter((s) => s.path !== active.path || s.kind !== "file"),
        ].slice(0, 20),
      );
  }, [active?.id, refresh]);
  useEffect(() => {
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [refresh]);
  const rememberDirectory = useCallback(async (path: string, name: string) => {
    const request = ++serial.current;
    if (native) {
      const sources = await invoke<RecentSource[]>("record_recent_directory", {
        path,
      });
      if (mounted.current && request === serial.current) setRecent(sources);
    } else {
      setRecent((items) =>
        [
          { kind: "directory" as const, path, name },
          ...items.filter((s) => s.path !== path || s.kind !== "directory"),
        ].slice(0, 20),
      );
    }
  }, []);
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
  return { recent, rememberDirectory, clear };
}
