import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { targetPlatform } from "./target-platform.mjs";
import { toolchainEnv } from "./toolchain.mjs";
// Launch the published Node entry point directly. cmd.exe parses forward slashes
// in the .cmd shim path as switches and also changes argument quoting.
const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  env: {
    ...toolchainEnv(),
    AUDIOLABEL_TARGET_PLATFORM: targetPlatform(process.argv.slice(2)),
  },
  stdio: "inherit",
  shell: false,
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
