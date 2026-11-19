import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { posix, win32 } from "node:path";
import { root, platforms } from "./lib.mjs";
import { toolchainEnv } from "../scripts/toolchain.mjs";

const linuxInstall = "Ubuntu 22.04 构建基线：\nsudo apt-get update\nsudo apt-get install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf libasound2-dev libssl-dev libfuse2 xdg-utils file\n其它发行版请按 https://v2.tauri.app/start/prerequisites/ 安装对应开发包。";
const windowsInstall = 'winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"\n已有 Visual Studio 时，在 Visual Studio Installer → 修改中勾选“使用 C++ 的桌面开发”、MSVC x64/x86 和 Windows SDK。';
const macInstall = "xcode-select --install\n若工具已安装但路径失效，用 xcode-select --print-path 核对；完整 Xcode 首次启动后完成许可与组件安装。";

// Bounded, read-only probes. Only npm.cmd requires the Windows command shell.
export function probeCommand(command, args, env) {
  const npmOnWindows = process.platform === "win32" && command === "npm";
  const result = spawnSync(npmOnWindows ? "npm.cmd" : command, args, {
    cwd: root, env, encoding: "utf8", timeout: 10_000, maxBuffer: 1024 * 1024,
    windowsHide: true, shell: npmOnWindows,
  });
  return {
    ok: !result.error && result.status === 0,
    output: (result.stdout ?? "").trim(),
    detail: result.error?.code === "ETIMEDOUT" ? "检查超时（10 秒）" :
      result.error?.code === "ENOENT" ? "未找到命令" :
        (result.error?.message ?? result.stderr ?? "").trim().split(/\r?\n/)[0].slice(0, 300),
  };
}

export function inspectEnvironment(platform, target, {
  env = toolchainEnv(), nodeVersion = process.versions.node,
  probe = (command, args) => probeCommand(command, args, env),
  exists = existsSync,
  list = (path) => { try { return readdirSync(path); } catch { return []; } },
} = {}) {
  if (!Object.hasOwn(platforms, platform) || !platforms[platform].targets.includes(target)) throw new Error("Unsupported preflight platform/target.");
  const checks = [];
  const record = (name, ok, fix, detail = "") => {
    checks.push({ name, ok: Boolean(ok), fix, detail });
    return Boolean(ok);
  };
  const command = (name, executable, args, fix) => {
    const result = probe(executable, args);
    record(name, result.ok, fix, result.ok ? "" : result.detail);
    return result;
  };
  // Keep repair commands pointed at the same project-local rustup used by packaging.
  const quote = (value) => platform === "windows" ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
  const rustup = (args) => {
    if (!env.CARGO_HOME || !env.RUSTUP_HOME) return `rustup ${args}`;
    const executable = (platform === "windows" ? win32.join : posix.join)(env.CARGO_HOME, "bin", platform === "windows" ? "rustup.exe" : "rustup");
    if (!exists(executable)) return `rustup ${args}`;
    return platform === "windows"
      ? `$env:CARGO_HOME = ${quote(env.CARGO_HOME)}; $env:RUSTUP_HOME = ${quote(env.RUSTUP_HOME)}; & ${quote(executable)} ${args}`
      : `CARGO_HOME=${quote(env.CARGO_HOME)} RUSTUP_HOME=${quote(env.RUSTUP_HOME)} ${quote(executable)} ${args}`;
  };
  const nodeFix = platform === "windows" ? "winget install --id OpenJS.NodeJS.LTS --exact" :
    platform === "macos" ? '已安装 Homebrew 时：\nbrew install node@22\nexport PATH="$(brew --prefix node@22)/bin:$PATH"\n也可使用 https://nodejs.org/en/download 的官方安装器。' :
      "已安装 nvm 时：\nnvm install 22\nnvm use 22\n未安装 nvm 时按 https://github.com/nvm-sh/nvm#installing-and-updating 安装，或使用 https://nodejs.org/en/download 的官方发行包。";
  const rustFix = platform === "windows" ? "winget install --id Rustlang.Rustup --exact\n重新打开终端后执行 rustup default stable-msvc" :
    "按 https://rustup.rs 安装 rustup：\ncurl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh\n安装后重新打开终端。";
  const [major, minor] = nodeVersion.split(".").map(Number);
  record(`Node.js >= 22.12（当前 ${nodeVersion}）`, major > 22 || (major === 22 && minor >= 12), nodeFix);
  command("npm", "npm", ["--version"], nodeFix);
  command("Git", "git", ["--version"], platform === "windows" ? "winget install --id Git.Git --exact" : platform === "macos" ? macInstall : "sudo apt-get install -y git");
  const manager = command("rustup", "rustup", ["--version"], rustFix);
  const toolchainFix = manager.ok ? rustup("toolchain install stable --profile minimal") + "\n" + rustup("default stable") : rustFix;
  command("Cargo", "cargo", ["--version"], toolchainFix);
  const compiler = command("Rust compiler", "rustc", ["-vV"], toolchainFix);
  command("Clippy", "cargo", ["clippy", "--version"], manager.ok ? rustup("component add clippy") : rustFix);
  const installed = probe("rustup", ["target", "list", "--installed"]);
  record(`Rust target: ${target}`, installed.ok && installed.output.split(/\r?\n/).includes(target), manager.ok ? rustup(`target add ${target}`) : rustFix, installed.detail);

  if (platform === "macos") {
    command("Xcode developer directory", "xcode-select", ["-p"], macInstall);
    command("Apple clang", "xcrun", ["--sdk", "macosx", "--find", "clang"], macInstall);
    const sdk = probe("xcrun", ["--sdk", "macosx", "--show-sdk-path"]);
    record("macOS SDK", sdk.ok && Boolean(sdk.output) && exists(sdk.output), macInstall, sdk.detail);
    for (const tool of ["hdiutil", "codesign", "osascript"]) {
      record(tool, exists(`/usr/bin/${tool}`), "这些工具由 macOS 提供；检查 /usr/bin 和系统安装是否完整，再通过系统更新修复。");
    }
  } else if (platform === "windows") {
    if (compiler.ok) record("MSVC Rust host toolchain", /^host: .*?-pc-windows-msvc$/m.test(compiler.output.replaceAll("\r", "")), rustup("override set stable-msvc"));
    const programFiles = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const vswherePath = win32.join(programFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe");
    // Query setup metadata, then inspect only installed MSVC version directories.
    // vswhere -find recursively searches installation files and can hit the probe deadline.
    const vc = probe(exists(vswherePath) ? vswherePath : "vswhere.exe", ["-utf8", "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"]);
    const installations = vc.output.split(/\r?\n/).map((path) => path.trim()).filter(Boolean);
    const msvcInstalled = vc.ok && installations.some((installation) => {
      const tools = win32.join(installation, "VC", "Tools", "MSVC");
      return list(tools).filter((version) => /^\d+(?:\.\d+)+$/.test(version)).some((version) =>
        ["Hostx64", "Hostx86", "Hostarm64"].some((host) => {
          const bin = win32.join(tools, version, "bin", host, "x64");
          return exists(win32.join(bin, "cl.exe")) && exists(win32.join(bin, "link.exe"));
        }));
    });
    record("MSVC x64 compiler and linker", msvcInstalled, windowsInstall, vc.detail);
    const registered = probe("reg.exe", ["query", "HKLM\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots", "/v", "KitsRoot10", "/reg:32"]);
    const sdkRoots = [env.WindowsSdkDir, registered.output.match(/KitsRoot10\s+REG_SZ\s+(.+)/)?.[1]?.trim(), win32.join(programFiles, "Windows Kits", "10")].filter(Boolean);
    const sdkInstalled = sdkRoots.some((sdkRoot) => list(win32.join(sdkRoot, "Lib")).filter((v) => /^10\.[\d.]+$/.test(v)).some((version) => [
      ["Include", version, "um", "Windows.h"], ["Include", version, "ucrt", "stdio.h"],
      ["Lib", version, "um", "x64", "kernel32.lib"], ["Lib", version, "ucrt", "x64", "ucrt.lib"],
      ["bin", version, "x64", "rc.exe"],
    ].every((parts) => exists(win32.join(sdkRoot, ...parts)))));
    record("Windows SDK headers, x64 libraries and resource compiler", sdkInstalled, windowsInstall);
  } else {
    for (const tool of ["cc", "c++", "make", "patchelf", "dpkg-deb", "file", "xdg-open"]) command(tool, tool, ["--version"], linuxInstall);
    const pkg = command("pkg-config", "pkg-config", ["--version"], linuxInstall);
    if (pkg.ok) {
      for (const module of ["webkit2gtk-4.1", "gtk+-3.0", "alsa", "openssl", "librsvg-2.0"]) command(`开发库 ${module}`, "pkg-config", ["--exists", module], linuxInstall);
      const indicator = probe("pkg-config", ["--exists", "ayatana-appindicator3-0.1"]);
      record("AppIndicator 开发库", indicator.ok || probe("pkg-config", ["--exists", "appindicator3-0.1"]).ok, linuxInstall);
    }
    const libraries = probe(exists("/sbin/ldconfig") ? "/sbin/ldconfig" : "ldconfig", ["-p"]);
    record("FUSE 2 runtime (libfuse.so.2)", libraries.ok && /\blibfuse\.so\.2\b/.test(libraries.output), linuxInstall, libraries.detail);
  }
  return { platform, target, checks, ok: checks.every((check) => check.ok) };
}

export function formatEnvironmentReport(report) {
  const lines = [`打包环境预检查：${report.platform} / ${report.target}`];
  for (const check of report.checks) lines.push(`${check.ok ? "[OK]" : "[缺失/不可用]"} ${check.name}${!check.ok && check.detail ? `：${check.detail}` : ""}`);
  if (!report.ok) {
    lines.push("", "修复建议（仅显示，不会自动执行；完成后重新运行）：");
    for (const fix of new Set(report.checks.filter((check) => !check.ok).map((check) => check.fix))) lines.push("", fix);
    lines.push("", "预检查未通过；尚未执行 npm ci、测试、编译或打包。");
  } else lines.push("环境预检查通过。依赖下载、编译/链接、签名及实际运行仍由后续步骤验证。");
  return lines.join("\n");
}

export function requireEnvironment(platform, target) {
  const report = inspectEnvironment(platform, target);
  console.log(formatEnvironmentReport(report));
  if (!report.ok) throw new Error("请先修复以上环境问题。");
  return report;
}
