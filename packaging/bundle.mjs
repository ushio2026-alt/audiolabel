import { spawn } from "node:child_process";
import { rmSync, mkdtempSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { root } from "./lib.mjs";
import { toolchainEnv } from "../scripts/toolchain.mjs";

function attempt(command, args) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: toolchainEnv(), stdio: ["inherit", "pipe", "pipe"], shell: false });
    let tail = "";
    for (const [source, destination] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      source.setEncoding("utf8");
      source.on("data", chunk => {
        destination.write(chunk);
        tail = (tail + chunk).slice(-65536);
      });
    }
    child.once("error", reject);
    child.once("close", (status, signal) => resolve({ status, signal, tail }));
  });
}

// Retry only Tauri's transient HTTP download failures, without repeating compilation.
// The module owns stale/partial installer cleanup; unsuccessful output is never collected.
export async function bundleWithRetry({ command, args, bundleDir, binaryPath, wait = setTimeout }) {
  const delays = [5000, 15000, 30000];
  const backupDir = mkdtempSync(join(dirname(binaryPath), ".bundle-input-"));
  const original = join(backupDir, "binary");
  let backedUp = false;
  try {
    copyFileSync(binaryPath, original);
    backedUp = true;
    for (let index = 0; ; index += 1) {
      rmSync(bundleDir, { recursive: true, force: true });
      copyFileSync(original, binaryPath);
      const result = await attempt(command, args);
      if (result.status === 0) return;
      const transientDownload = !result.signal
        && /Downloading https?:\/\//i.test(result.tail)
        && /failed to bundle project:[^\r\n]*http status:\s*(?:429|5\d\d)\b/i.test(result.tail);
      if (!transientDownload || index >= delays.length) {
        throw new Error(`${command} failed (${result.signal ?? result.status}). Packaging stopped.`);
      }
      console.warn(`Temporary packaging download failure; retrying bundle in ${delays[index] / 1000}s (${index + 2}/${delays.length + 1}).`);
      await wait(delays[index]);
    }
  } finally {
    try { if (backedUp) copyFileSync(original, binaryPath); }
    finally { rmSync(backupDir, { recursive: true, force: true }); }
  }
}
