import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "../../lib/errors";
import { emptyMarks, workspaceMarks, type MarkChange } from "./file-marks";

export function useFileMarks(workspace: string, revision: number) {
  const [marks, setMarks] = useState(emptyMarks);
  const [ready, setReady] = useState(false), [error, setError] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0), saving = useRef(false);
  const refresh = useCallback(async () => {
    if (saving.current) { generation.current++; return; }
    const ticket = ++generation.current;
    try {
      const next = await workspaceMarks(workspace);
      if (generation.current === ticket) { setMarks(next); setError(""); setReady(true); }
    } catch (e) { if (generation.current === ticket) { setReady(false); setError(errorText(e)); } }
  }, [workspace]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("audiolabel-file-marks");
      channel.current.onmessage = refresh;
    }
    window.addEventListener("focus", refresh);
    return () => { channel.current?.close(); channel.current = null; mounted.current = false; generation.current++; window.removeEventListener("focus", refresh); };
  }, [refresh, revision]);
  async function save(change: MarkChange) {
    if (saving.current) throw new Error("正在保存标记");
    saving.current = true;
    const ticket = ++generation.current;
    try {
      const next = await workspaceMarks(workspace, change);
      channel.current?.postMessage("changed");
      if (generation.current === ticket) { setMarks(next); setError(""); }
    } finally {
      saving.current = false;
      if (mounted.current && generation.current !== ticket) void refresh();
    }
  }
  return { marks, ready, error, save, refresh };
}
