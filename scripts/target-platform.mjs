/** Target, never the build host, selects the one shortcut file bundled by Vite. */
export function targetPlatform(args = []) {
  const index = args.indexOf("--target");
  const target =
    (index >= 0
      ? args[index + 1]
      : args.find((a) => a.startsWith("--target="))?.slice(9)) ??
    process.env.TAURI_ENV_TARGET_TRIPLE;
  const explicit = process.env.AUDIOLABEL_TARGET_PLATFORM;
  const platform = target
    ? target.includes("apple-darwin")
      ? "macos"
      : target.includes("windows")
        ? "windows"
        : target.includes("linux")
          ? "linux"
          : undefined
    : (explicit ??
      { darwin: "macos", win32: "windows", linux: "linux" }[process.platform]);
  if (!["macos", "windows", "linux"].includes(platform))
    throw new Error(
      `Unsupported AudioLabel target: ${target ?? explicit ?? process.platform}`,
    );
  return platform;
}
