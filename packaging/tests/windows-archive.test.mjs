import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { extractWindowsZip } from "../windows-archive.mjs";

// A stored ZIP containing nsis-3.11/test ' [ok]/payload.txt.
const archive = Buffer.from("UEsDBBQAAAAAAKqIcF16rk6zGAAAABgAAAAhAAAAbnNpcy0zLjExL3Rlc3QgJyBbb2tdL3BheWxvYWQudHh0dmVyaWZpZWQgYXJjaGl2ZSBwYXlsb2FkUEsBAhQDFAAAAAAAqohwXXquTrMYAAAAGAAAACEAAAAAAAAAAAAAAIABAAAAAG5zaXMtMy4xMS90ZXN0ICcgW29rXS9wYXlsb2FkLnR4dFBLBQYAAAAAAQABAE8AAABXAAAAAAA=", "base64");

test("Windows extraction ignores incompatible archive modules inherited from pwsh", { skip: process.platform !== "win32" }, t => {
  const dir = mkdtempSync(join(tmpdir(), "AudioLabel ZIP ' [test] "));
  const previous = process.env.PSModulePath;
  t.after(() => {
    if (previous === undefined) delete process.env.PSModulePath; else process.env.PSModulePath = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  // Reproduce the failing module-resolution boundary without changing the runner.
  const modules = join(dir, "modules"), module = join(modules, "Microsoft.PowerShell.Archive");
  mkdirSync(module, { recursive: true });
  writeFileSync(join(module, "Microsoft.PowerShell.Archive.psm1"), `function Expand-Archive { throw 'Cannot find an overload for "ExtractToDirectory" and the argument count: "3".' }; Export-ModuleMember -Function Expand-Archive`);
  process.env.PSModulePath = `${modules};${previous ?? ""}`;
  const zip = join(dir, "tool ' [verified].zip"), stage = join(dir, "stage");
  writeFileSync(zip, archive); mkdirSync(stage);
  // Only this child loads a locally generated fixture module; do not change machine policy.
  const broken = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-Command",
    "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:AUDIOLABEL_TOOL_ZIP -DestinationPath $env:AUDIOLABEL_TOOL_STAGE -Force"], {
    encoding: "utf8", env: { ...process.env, AUDIOLABEL_TOOL_ZIP: zip, AUDIOLABEL_TOOL_STAGE: stage },
  });
  assert.notEqual(broken.status, 0);
  assert.match(broken.stderr, /ExtractToDirectory.*argument count.*3/s);
  extractWindowsZip(zip, stage);
  assert.equal(readFileSync(join(stage, "nsis-3.11/test ' [ok]/payload.txt"), "utf8"), "verified archive payload");
  // Extraction errors must still fail packaging, rather than silently accepting partial tools.
  const invalid = join(dir, "invalid.zip"), invalidStage = join(dir, "invalid-stage");
  writeFileSync(invalid, "not a zip"); mkdirSync(invalidStage);
  assert.throws(() => extractWindowsZip(invalid, invalidStage), /failed/);
  assert.equal(existsSync(join(invalidStage, "nsis-3.11")), false);
});
