import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "../lib.mjs";

test("desktop launcher runs the real Tauri CLI from a directory with spaces", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "AudioLabel CLI with spaces "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [join(root, "scripts/desktop.mjs"), "--version"], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /tauri(?:-cli)? \d+\.\d+\.\d+/);
});

test("desktop launcher preserves CLI argument validation failures", () => {
  const result = spawnSync(process.execPath, [join(root, "scripts/desktop.mjs"), "--not-an-audiolabel-option"], { cwd: root, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not-an-audiolabel-option/);
});
