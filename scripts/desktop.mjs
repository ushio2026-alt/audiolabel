import { spawnSync } from "node:child_process";
import { targetPlatform } from "./target-platform.mjs";
import { toolchainEnv } from "./toolchain.mjs";
const command =
  process.platform === "win32"
    ? "node_modules/.bin/tauri.cmd"
    : "node_modules/.bin/tauri";
const result = spawnSync(command, process.argv.slice(2), {
  env: {
    ...toolchainEnv(),
    AUDIOLABEL_TARGET_PLATFORM: targetPlatform(process.argv.slice(2)),
  },
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
