import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { toolchainEnv } from "../scripts/toolchain.mjs";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const platforms = {
  windows: { host: "win32", targets: ["x86_64-pc-windows-msvc"], bundles: ["nsis"], extensions: [".exe"] },
  macos: { host: "darwin", targets: ["aarch64-apple-darwin", "x86_64-apple-darwin"], bundles: ["dmg"], extensions: [".dmg"] },
  linux: { host: "linux", targets: ["x86_64-unknown-linux-gnu"], bundles: ["appimage", "deb"], extensions: [".AppImage", ".deb"] },
};

export function run(command, args, options = {}) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  const windowsNpm = process.platform === "win32" && command === "npm";
  const result = spawnSync(windowsNpm ? "npm.cmd" : command, args, {
    cwd: root,
    env: toolchainEnv(),
    stdio: "inherit",
    ...options,
    // Only fixed npm arguments use cmd.exe; user values go to Node without a shell.
    shell: windowsNpm,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? result.status}). Packaging stopped.`);
}

export function git(args, cwd = root) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.trim() || "failed"}`);
  return result.stdout.trim();
}

// Stable release tags are deliberately limited to vMAJOR.MINOR.PATCH.
export function readVersion(cwd = root) {
  const read = (file) => readFileSync(resolve(cwd, file), "utf8");
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
  const cargoSection = read("Cargo.toml").match(/\[workspace\.package\]([^]*?)(?=\n\[|$)/)?.[1];
  const cargoVersion = cargoSection?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  const tauriVersion = typeof tauri.version === "string" && tauri.version.endsWith(".json")
    ? JSON.parse(readFileSync(resolve(cwd, "src-tauri", tauri.version), "utf8")).version
    : tauri.version;
  const versions = [pkg.version, lock.version, lock.packages?.[""]?.version, tauriVersion, cargoVersion];
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(pkg.version) || versions.some((v) => v !== pkg.version)) {
    throw new Error(`Release versions must agree and use MAJOR.MINOR.PATCH: ${JSON.stringify(versions)}`);
  }
  return pkg.version;
}
