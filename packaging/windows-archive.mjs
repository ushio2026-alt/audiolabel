import { run } from "./lib.mjs";
import { toolchainEnv } from "../scripts/toolchain.mjs";

// Avoid resolving Microsoft.PowerShell.Archive through inherited PSModulePath:
// pwsh can expose a module requiring a ZipFile overload absent from .NET Framework.
// The two-argument overload is available in Windows PowerShell's .NET Framework.
export function extractWindowsZip(archive, destination) {
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:AUDIOLABEL_TOOL_ZIP, $env:AUDIOLABEL_TOOL_STAGE)"], {
    env: { ...toolchainEnv(), AUDIOLABEL_TOOL_ZIP: archive, AUDIOLABEL_TOOL_STAGE: destination },
  });
}
