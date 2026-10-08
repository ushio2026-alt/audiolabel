// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { client } from "../../lib/desktop";
import { acquireStatusIcon } from "./status-icon-resources";
it("shares one read and URL across consumers, then releases it with the last owner", async () => {
  const original = client.readStatusIcon;
  const read = vi.fn(async () => new Uint8Array([71,73,70])); client.readStatusIcon = read;
  const create = vi.fn(() => "blob:icon"); const revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  try {
    const first = acquireStatusIcon("shared.gif"), second = acquireStatusIcon("shared.gif");
    expect(await first.ready).toBe("blob:icon"); expect(await second.ready).toBe("blob:icon");
    expect(read).toHaveBeenCalledTimes(1); expect(create).toHaveBeenCalledTimes(1);
    first.release(); first.release(); expect(revoke).not.toHaveBeenCalled();
    second.release(); expect(revoke).toHaveBeenCalledOnce();
  } finally { client.readStatusIcon = original; vi.unstubAllGlobals(); }
});
it("does not create a URL when all consumers leave during a pending read", async () => {
  let resolve!: (bytes: Uint8Array) => void;
  const original = client.readStatusIcon;
  client.readStatusIcon = () => new Promise(r => { resolve = r; });
  const create = vi.fn(); vi.stubGlobal("URL", class extends URL { static createObjectURL = create; });
  try { const owner = acquireStatusIcon("cancelled.gif"); owner.release(); resolve(new Uint8Array([1])); await owner.ready; expect(create).not.toHaveBeenCalled(); }
  finally { client.readStatusIcon = original; vi.unstubAllGlobals(); }
});
