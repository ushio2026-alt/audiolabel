import { mkdirSync, openSync, closeSync, rmSync, appendFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { root, platforms, run, git, readVersion } from "./lib.mjs";
import { collectArtifacts } from "./artifacts.mjs";
import { requireEnvironment } from "./preflight.mjs";
import { bundleWithRetry } from "./bundle.mjs";
import { prepareTools } from "./tools.mjs";

export async function packagePlatform(platform) {
  let locked = false;
  const inCI = process.env.GITHUB_ACTIONS === "true";
  const lockDir = inCI ? resolve(root, process.env.CARGO_TARGET_DIR ?? "target") : join(root, "packaging/out");
  const lock = join(lockDir, ".audiolabel-package.lock");
  try {
    const spec = platforms[platform];
    const input = process.argv.slice(2);
    if (input.length === 1 && input[0] === "--help") {
      console.log(`Usage: node packaging/${platform}.mjs [--target ${spec.targets.join("|")}] [--check-env]\nChecks environment, installs npm dependencies, tests, compiles and bundles on ${platform}.\n--check-env only inspects prerequisites; it does not install or build anything.`);
      return;
    }
    const checkOnly = input.includes("--check-env");
    const args = input.filter((arg) => arg !== "--check-env");
    if (input.filter((arg) => arg === "--check-env").length > 1 || (args.length && (args.length !== 2 || args[0] !== "--target"))) throw new Error("Supported options: --target <target>, --check-env. Checks cannot be skipped locally.");
    if (process.platform !== spec.host) throw new Error(`Run ${platform} packaging on ${platform}; current host is ${process.platform}.`);
    const target = args[1] ?? (platform === "macos" && process.arch === "x64" ? "x86_64-apple-darwin" : spec.targets[0]);
    if (!spec.targets.includes(target)) throw new Error(`Unsupported ${platform} target: ${target}`);
    process.chdir(root);
    requireEnvironment(platform, target);
    if (checkOnly) return;
    const version = readVersion();
    const sha = git(["rev-parse", "HEAD"]);
    const dirty = git(["status", "--porcelain"]).length > 0;
    const commonSha = process.env.AUDIOLABEL_COMMON_CHECKS_SHA;
    if (commonSha && (process.env.GITHUB_ACTIONS !== "true" || commonSha !== sha || dirty)) throw new Error("Shared checks must have passed for this exact, clean GitHub Actions commit.");
    mkdirSync(lockDir, { recursive: true });
    try { closeSync(openSync(lock, "wx")); } catch { throw new Error(`Another packaging run holds ${lock}. If a previous run crashed, remove that lock after confirming it has stopped.`); }
    locked = true;
    process.env.AUDIOLABEL_TARGET_PLATFORM = platform;
    process.env.CARGO_TARGET_DIR = resolve(process.env.CARGO_TARGET_DIR ?? "target");
    // Keep Rust debug/test artifacts bounded on standard hosted runners.
    process.env.CARGO_PROFILE_DEV_DEBUG ??= "0";
    process.env.CARGO_PROFILE_TEST_DEBUG ??= "0";
    process.env.CARGO_INCREMENTAL ??= "0";
    await prepareTools(platform);
    run("npm", ["ci"]);
    // Check the actual platform CLI before spending time compiling Rust.
    run(process.execPath, ["scripts/desktop.mjs", "--version"]);
    if (!commonSha) run("npm", ["run", "check:common"]);
    else console.log(`Shared checks already passed for ${sha}. Running native checks on ${platform}.`);
    run("npm", ["run", "check:native"]);
    const bundleDir = join(process.env.CARGO_TARGET_DIR, target, "release/bundle");
    // No stale installer from an older run may be uploaded as a new result.
    rmSync(bundleDir, { recursive: true, force: true });
    const config = `packaging/tauri.${platform}.json`;
    const options = ["--target", target, "--config", config, "--ci"];
    run(process.execPath, ["scripts/desktop.mjs", "build", ...options, "--no-bundle", "--", "--locked"]);
    await bundleWithRetry({ command: process.execPath, args: ["scripts/desktop.mjs", "bundle", ...options, "--bundles", spec.bundles.join(",")], bundleDir, binaryPath: join(process.env.CARGO_TARGET_DIR, target, "release", platform === "windows" ? "AudioLabel.exe" : "AudioLabel") });
    if (platform === "macos") {
      // Keep the .app directory as the archive root expected by Tauri's installer.
      const appDir = join(bundleDir, "macos");
      run("/usr/bin/tar", ["-czf", join(appDir, `AudioLabel_${version}_${target}.app.tar.gz`), "-C", appDir, "AudioLabel.app"],
        { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    }
    const outputDir = join(root, "packaging/out", target);
    const artifacts = await collectArtifacts({ bundleDir, outputDir, extensions: spec.extensions, version, target, sha, dirty, inPlace: inCI });
    if (inCI && process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `manifest=${artifacts.manifestPath}\npaths<<AUDIOLABEL_ARTIFACTS\n${artifacts.paths.join("\n")}\nAUDIOLABEL_ARTIFACTS\n`);
    }
    console.log(`\nInstallers and checksums: ${artifacts.outputDir}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (locked) rmSync(lock, { force: true });
  }
}
