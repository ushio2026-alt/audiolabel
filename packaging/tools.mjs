import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, mkdtempSync, copyFileSync, renameSync, rmSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";
import { root, run } from "./lib.mjs";
import { toolchainEnv } from "../scripts/toolchain.mjs";

const pins = JSON.parse(readFileSync(new URL("./tools.json", import.meta.url), "utf8"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

// Pin official release asset IDs and hashes instead of depending on the public
// /releases/download redirect/cache path. Credentials are sent only to the API.
export async function downloadVerifiedTool(asset, destination, { fetcher = fetch, wait = setTimeout, token = process.env.GH_TOKEN } = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(asset.repository) || !Number.isSafeInteger(asset.assetId)
    || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 32 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error("Invalid pinned tool metadata.");
  if (existsSync(destination) && statSync(destination).size === asset.size) {
    const cached = readFileSync(destination);
    if (cached.length === asset.size && hash(cached) === asset.sha256) return;
  }
  const url = `https://api.github.com/repos/${asset.repository}/releases/assets/${asset.assetId}`;
  const delays = [1000, 5000, 15000];
  for (let index = 0; ; index += 1) {
    try {
      const signal = AbortSignal.timeout(120000);
      let response = await fetcher(url, {
        headers: { Accept: "application/octet-stream", "X-GitHub-Api-Version": "2022-11-28", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        redirect: "manual", signal,
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        let location;
        try { location = new URL(response.headers.get("location") ?? ""); }
        catch { throw new Error("Invalid tool download redirect."); }
        if (location.protocol !== "https:" || location.hostname !== "release-assets.githubusercontent.com") throw new Error("Unexpected tool download redirect.");
        await response.body?.cancel();
        response = await fetcher(location.href, { redirect: "error", signal });
      }
      if (!response.ok) {
        await response.body?.cancel();
        const error = new Error(`Tool download failed: HTTP ${response.status}`);
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > asset.size) throw new Error("Tool download exceeded pinned size.");
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (size !== asset.size || hash(bytes) !== asset.sha256) throw new Error("Tool download failed pinned size/SHA-256 verification.");
      mkdirSync(dirname(destination), { recursive: true });
      const temporary = `${destination}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, bytes);
        renameSync(temporary, destination);
      } finally { rmSync(temporary, { force: true }); }
      console.log(`Verified packaging tool: ${asset.name}`);
      return;
    } catch (error) {
      const retryable = error.retryable || ["TypeError", "TimeoutError", "AbortError"].includes(error.name);
      if (!retryable || index >= delays.length) throw error;
      console.warn(`Temporary tool download failure; retry ${index + 2}/${delays.length + 1} in ${delays[index] / 1000}s.`);
      await wait(delays[index]);
    }
  }
}

export async function prepareTools(platform) {
  if (platform === "macos") return;
  if (!(platform in pins) || !["windows", "linux"].includes(platform)) throw new Error("Expected windows or linux packaging tools.");
  const cli = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages["node_modules/@tauri-apps/cli"].version;
  if (cli !== pins.tauriCli) throw new Error(`Update packaging/tools.json for Tauri CLI ${cli} before packaging.`);
  const toolsDir = join(resolve(root, process.env.CARGO_TARGET_DIR ?? "target"), ".tauri");
  const downloads = join(toolsDir, "downloads");
  for (const asset of pins[platform]) await downloadVerifiedTool(asset, join(downloads, asset.name));
  if (platform === "linux") {
    for (const asset of pins.linux) {
      const destination = join(toolsDir, asset.name);
      copyFileSync(join(downloads, asset.name), destination);
      chmodSync(destination, 0o755);
    }
  } else {
    if (process.platform !== "win32") throw new Error("Extract NSIS tools on Windows.");
    const stage = mkdtempSync(join(toolsDir, "nsis-stage-"));
    try {
      run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:AUDIOLABEL_TOOL_ZIP -DestinationPath $env:AUDIOLABEL_TOOL_STAGE -Force"], {
        env: { ...toolchainEnv(), AUDIOLABEL_TOOL_ZIP: join(downloads, "nsis-3.11.zip"), AUDIOLABEL_TOOL_STAGE: stage },
      });
      const extracted = join(stage, "nsis-3.11");
      if (!existsSync(join(extracted, "makensis.exe"))) throw new Error("Invalid NSIS tool archive layout.");
      const plugins = join(extracted, "Plugins/x86-unicode/additional");
      mkdirSync(plugins, { recursive: true });
      copyFileSync(join(downloads, "nsis_tauri_utils.dll"), join(plugins, "nsis_tauri_utils.dll"));
      rmSync(join(toolsDir, "NSIS"), { recursive: true, force: true });
      renameSync(extracted, join(toolsDir, "NSIS"));
    } finally { rmSync(stage, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  prepareTools(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
