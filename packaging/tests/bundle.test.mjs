import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundleWithRetry } from "../bundle.mjs";

function fixture(t, failures, message = "Downloading https://example.invalid/tool.zip\nfailed to bundle project: `http status: 504`") {
  const dir = mkdtempSync(join(tmpdir(), "AudioLabel bundle retry "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bundleDir = join(dir, "bundle");
  const counter = join(dir, "count");
  const binaryPath = join(dir, "AudioLabel.exe");
  writeFileSync(binaryPath, "original executable");
  mkdirSync(bundleDir);
  writeFileSync(join(bundleDir, "stale.exe"), "old installer");
  const script = join(dir, "bundler.mjs");
  writeFileSync(script, `
    import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
    import { join } from "node:path";
    const [dir, counter, failures, message, binary] = process.argv.slice(2);
    if (existsSync(dir)) { console.error("stale or partial bundle survived"); process.exit(2); }
    if (readFileSync(binary, "utf8") !== "original executable") { console.error("patched executable survived"); process.exit(2); }
    writeFileSync(binary, "patched by bundler");
    const count = existsSync(counter) ? Number(readFileSync(counter, "utf8")) + 1 : 1;
    writeFileSync(counter, String(count));
    mkdirSync(dir);
    if (count <= Number(failures)) {
      writeFileSync(join(dir, "partial.exe"), "partial installer");
      console.error(message); process.exit(1);
    }
    writeFileSync(join(dir, "installer.exe"), "complete installer");
  `);
  const waits = [];
  return {
    bundleDir, waits, binaryPath,
    count: () => Number(readFileSync(counter, "utf8")),
    run: () => bundleWithRetry({ command: process.execPath, args: [script, bundleDir, counter, String(failures), message, binaryPath], bundleDir, binaryPath, wait: async ms => { waits.push(ms); } }),
  };
}

test("bundle retries transient downloads and removes stale and partial installers", async t => {
  const item = fixture(t, 2);
  await item.run();
  assert.equal(item.count(), 3);
  assert.equal(item.waits.length, 2);
  assert.deepEqual(readdirSync(item.bundleDir), ["installer.exe"]);
  assert.equal(readFileSync(item.binaryPath, "utf8"), "original executable");
});

test("bundle gives up after bounded download retries", async t => {
  const item = fixture(t, 100);
  await assert.rejects(item.run(), /Packaging stopped/);
  assert.equal(item.count(), 4);
  assert.equal(item.waits.length, 3);
  assert.ok(item.waits.every(ms => ms > 0) && item.waits.reduce((a, b) => a + b, 0) <= 60000);
  assert.equal(readFileSync(item.binaryPath, "utf8"), "original executable");
});

for (const message of [
  "Downloading https://example.invalid/tool.zip\nfailed to bundle project: `http status: 404`",
  "Downloading https://example.invalid/tool.zip\nfailed to bundle project: checksum mismatch",
  "failed to bundle project: invalid configuration",
]) {
  test(`bundle does not retry permanent failures: ${message.split("\n").at(-1)}`, async t => {
    const item = fixture(t, 1, message);
    await assert.rejects(item.run(), /Packaging stopped/);
    assert.equal(item.count(), 1);
    assert.equal(item.waits.length, 0);
  });
}

test("successful bundle runs once", async t => {
  const item = fixture(t, 0);
  await item.run();
  assert.equal(item.count(), 1);
  assert.equal(item.waits.length, 0);
});
