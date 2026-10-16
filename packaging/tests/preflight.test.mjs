import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { inspectEnvironment, formatEnvironmentReport, probeCommand } from "../preflight.mjs";
import { root } from "../lib.mjs";

const targets = { macos: "aarch64-apple-darwin", windows: "x86_64-pc-windows-msvc", linux: "x86_64-unknown-linux-gnu" };
const ok = (output = "") => ({ ok: true, output, detail: "" });
const missing = (detail = "未找到命令") => ({ ok: false, output: "", detail });

// Model the external OS/tool responses; never execute installers in tests.
function environment(platform, overrides = {}) {
  return {
    nodeVersion: "22.12.0", env: {},
    exists: () => true,
    list: (path) => path.endsWith("MSVC") ? ["14.44.35207"] : ["10.0.22621.0"],
    probe: (command, args) => {
      if (command === "rustc") return ok(`host: ${targets[platform]}\n`);
      if (command === "rustup" && args[0] === "target") return ok(targets[platform]);
      if (command === "xcrun" && args.includes("--show-sdk-path")) return ok("/SDK/MacOSX.sdk");
      if (command.endsWith("vswhere.exe")) return ok("C:\\VS\r\n");
      if (command.endsWith("ldconfig")) return ok("libfuse.so.2 (libc6,x86-64) => /lib/x86_64-linux-gnu/libfuse.so.2");
      return ok();
    },
    ...overrides,
  };
}

test("healthy macOS, Windows and Linux build environments pass", () => {
  for (const platform of Object.keys(targets)) {
    assert.equal(inspectEnvironment(platform, targets[platform], environment(platform)).ok, true, platform);
  }
});

test("old Node and multiple missing tools are collected in one actionable report", () => {
  const report = inspectEnvironment("macos", targets.macos, environment("macos", {
    nodeVersion: "22.11.0", probe: () => missing(), exists: () => false,
  }));
  const text = formatEnvironmentReport(report);
  assert.equal(report.ok, false);
  for (const expected of ["Node.js", "npm", "Git", "Clippy", "macOS SDK", "brew install node@22", "xcode-select --install", "https://sh.rustup.rs", "尚未执行 npm ci"]) assert.ok(text.includes(expected), expected);
  assert.equal(text.match(/xcode-select --install/g).length, 1, "repair instructions are deduplicated");
});

test("Node version boundary accepts newer majors and rejects 20 and early 22", () => {
  for (const [version, expected] of [["20.19.0", false], ["22.11.9", false], ["22.12.0", true], ["24.0.0", true], ["25.4.0", true]]) {
    assert.equal(inspectEnvironment("macos", targets.macos, environment("macos", { nodeVersion: version })).ok, expected, version);
  }
});

test("missing Clippy and target fixes use the selected project-local Rust environment", () => {
  const base = environment("macos");
  const report = inspectEnvironment("macos", "x86_64-apple-darwin", {
    ...base,
    env: { CARGO_HOME: "/project with spaces/.tools/cargo", RUSTUP_HOME: "/project with spaces/.tools/rustup" },
    probe: (command, args) => command === "cargo" && args[0] === "clippy" ? missing("component missing") : base.probe(command, args),
  });
  const text = formatEnvironmentReport(report);
  assert.deepEqual(report.checks.filter((check) => !check.ok).map((check) => check.name), ["Clippy", "Rust target: x86_64-apple-darwin"]);
  assert.ok(text.includes("CARGO_HOME='/project with spaces/.tools/cargo'"));
  assert.ok(text.includes("'/project with spaces/.tools/cargo/bin/rustup' component add clippy"));
  assert.ok(text.includes("target add x86_64-apple-darwin"));
});

test("an invalid macOS SDK directory fails even if xcrun exits successfully", () => {
  const report = inspectEnvironment("macos", targets.macos, environment("macos", { exists: (path) => path !== "/SDK/MacOSX.sdk" }));
  assert.deepEqual(report.checks.filter((check) => !check.ok).map((check) => check.name), ["macOS SDK"]);
});

test("Windows discovers MSVC outside PATH and checks SDK libraries, not just its folder", () => {
  const base = environment("windows");
  const commands = [];
  const report = inspectEnvironment("windows", targets.windows, {
    ...base,
    probe: (command, args) => { commands.push(command); return base.probe(command, args); },
    exists: (path) => !path.endsWith("ucrt.lib"),
  });
  assert.equal(commands.includes("cl.exe"), false);
  assert.ok(commands.some((command) => command.endsWith("vswhere.exe")));
  assert.deepEqual(report.checks.filter((check) => !check.ok).map((check) => check.name), ["Windows SDK headers, x64 libraries and resource compiler"]);
  assert.match(formatEnvironmentReport(report), /Microsoft\.VisualStudio\.Workload\.VCTools/);
});

test("Windows SDK may live in the path registered by its installer", () => {
  const base = environment("windows");
  const report = inspectEnvironment("windows", targets.windows, {
    ...base,
    probe: (command, args) => command === "reg.exe" ? ok("    KitsRoot10    REG_SZ    D:\\Custom SDK\\10\\") : base.probe(command, args),
    list: (path) => path.endsWith("MSVC") ? base.list(path) : path.startsWith("D:\\Custom SDK") ? ["10.0.22621.0"] : [],
  });
  assert.equal(report.ok, true);
});

test("Windows GNU Rust host and missing Visual Studio are both reported", () => {
  const base = environment("windows");
  const report = inspectEnvironment("windows", targets.windows, {
    ...base,
    probe: (command, args) => command === "rustc" ? ok("host: x86_64-pc-windows-gnu") : command.endsWith("vswhere.exe") ? ok() : base.probe(command, args),
  });
  assert.equal(report.checks.filter((check) => !check.ok).length, 2);
  assert.match(formatEnvironmentReport(report), /rustup override set stable-msvc/);
});

test("Linux detects missing development libraries and accepts either indicator implementation", () => {
  const base = environment("linux");
  const report = inspectEnvironment("linux", targets.linux, {
    ...base,
    probe: (command, args) => command === "pkg-config" && ["alsa", "webkit2gtk-4.1", "ayatana-appindicator3-0.1"].includes(args[1]) ? missing("package not found") : base.probe(command, args),
  });
  assert.deepEqual(report.checks.filter((check) => !check.ok).map((check) => check.name), ["开发库 webkit2gtk-4.1", "开发库 alsa"]);
  const text = formatEnvironmentReport(report);
  assert.match(text, /libasound2-dev/);
  assert.equal(text.match(/sudo apt-get update/g).length, 1);
});

test("a stalled or missing OS tool fails without hiding the remaining checks", () => {
  const base = environment("linux");
  const report = inspectEnvironment("linux", targets.linux, {
    ...base,
    probe: (command, args) => command.endsWith("ldconfig") ? missing("检查超时（10 秒）") : base.probe(command, args),
  });
  assert.match(formatEnvironmentReport(report), /FUSE 2 runtime.*检查超时/);
  assert.equal(probeCommand("audiolabel-command-that-does-not-exist", [], process.env).ok, false);
});

test("real packaging entry stops before npm ci when tools are missing, including check-only mode", (t) => {
  const platform = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
  const emptyPath = mkdtempSync(join(tmpdir(), "audiolabel-empty-path-"));
  t.after(() => rmSync(emptyPath, { force: true, recursive: true }));
  for (const args of [[], ["--check-env"]]) {
    const result = spawnSync(process.execPath, [join(root, "packaging", `${platform}.mjs`), ...args], {
      env: { ...process.env, PATH: emptyPath }, cwd: emptyPath, encoding: "utf8", timeout: 30_000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /\[缺失\/不可用\] npm/);
    assert.match(result.stdout, /修复建议/);
    assert.doesNotMatch(result.stdout, /> npm ci/);
  }
});

// Reproduce the CI boundary: recursive vswhere file discovery times out even
// though the installation metadata and the x64 compiler/linker are available.
test("Windows preflight accepts installed MSVC without recursive vswhere discovery", () => {
  const base = environment("windows");
  const tool = win32.join("C:/VS", "VC", "Tools", "MSVC", "14.44.35207", "bin", "Hostx64", "x64");
  const report = inspectEnvironment("windows", targets.windows, {
    ...base,
    probe: (command, args) => command.endsWith("vswhere.exe")
      ? args.includes("-find") ? missing("检查超时（10 秒）") : ok("C:/VS\r\n")
      : base.probe(command, args),
    list: (path) => path === win32.join("C:/VS", "VC", "Tools", "MSVC") ? ["14.44.35207"] : base.list(path),
    exists: (path) => /(?:cl|link)\.exe$/.test(path)
      ? [win32.join(tool, "cl.exe"), win32.join(tool, "link.exe")].includes(path) : base.exists(path),
  });
  assert.equal(report.ok, true, formatEnvironmentReport(report));
});

test("Windows requires compiler and linker together in one installed x64 toolset", () => {
  const base = environment("windows");
  for (const absent of ["cl.exe", "link.exe"]) {
    const report = inspectEnvironment("windows", targets.windows, {
      ...base, exists: (path) => !path.endsWith(absent),
    });
    assert.deepEqual(report.checks.filter((check) => !check.ok).map((check) => check.name), ["MSVC x64 compiler and linker"], absent);
  }
  const report = inspectEnvironment("windows", targets.windows, {
    ...base,
    list: (path) => path.endsWith("MSVC") ? ["14.43", "14.44", "unrelated"] : base.list(path),
    exists: (path) => path.endsWith("cl.exe") ? path.includes("14.43")
      : path.endsWith("link.exe") ? path.includes("14.44") : base.exists(path),
  });
  assert.equal(report.ok, false, "different versions must not supply half a toolset each");
});

test("Windows still reports metadata timeouts and missing toolsets", () => {
  const base = environment("windows");
  for (const discovery of [missing("检查超时（10 秒）"), ok("")]) {
    const report = inspectEnvironment("windows", targets.windows, {
      ...base,
      probe: (command, args) => command.endsWith("vswhere.exe") ? discovery : base.probe(command, args),
    });
    assert.equal(report.ok, false);
    if (!discovery.ok) assert.match(formatEnvironmentReport(report), /MSVC x64 compiler and linker.*检查超时/);
  }
  const report = inspectEnvironment("windows", targets.windows, {
    ...base, list: (path) => path.endsWith("MSVC") ? [] : base.list(path),
  });
  assert.equal(report.ok, false);
});
