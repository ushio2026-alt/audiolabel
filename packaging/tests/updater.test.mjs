import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { signUpdates, updateManifest } from "../updater.mjs";
import { platforms } from "../lib.mjs";

test("tag uploads sign packages with the locked Tauri CLI, never the disk image", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "update-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = createRequire(import.meta.url).resolve(
    "@tauri-apps/cli/tauri.js",
  );
  const key = join(dir, "test.key");
  const password = "ephemeral-test-only";
  execFileSync(
    process.execPath,
    [cli, "signer", "generate", "--ci", "-p", password, "-w", key],
    { stdio: "ignore" },
  );
  const env = {
    ...process.env,
    AUDIOLABEL_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(),
    AUDIOLABEL_UPDATER_PUBLIC_KEY: readFileSync(key + ".pub", "utf8").trim(),
    AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD: password,
  };
  const manifests = new Map();
  for (const spec of Object.values(platforms))
    for (const target of spec.targets) {
      const assets = spec.extensions.map((ext) => ({
        name: `AudioLabel-${target}${ext}`,
        size: 4,
      }));
      const paths = assets.map((asset) => join(dir, asset.name));
      paths.forEach((path) => writeFileSync(path, "test"));
      const info = join(dir, "build-info.json");
      const manifest = { version: "0.0.42", target, assets };
      assert.throws(
        () => signUpdates(manifest, paths, info, {}),
        /signing keys/,
      );
      assert.throws(
        () =>
          signUpdates(manifest, paths, info, {
            ...env,
            AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD: "",
          }),
        /signing keys/,
      );
      signUpdates(manifest, paths, info, env);
      manifests.set(target, JSON.parse(readFileSync(info, "utf8")));
    }
  const build = () =>
    updateManifest(manifests, "owner/name", "0.0.42", "更新内容");
  const data = JSON.parse(build());
  assert.equal(data.notes, "更新内容");
  assert.deepEqual(Object.keys(data.platforms).sort(), [
    "darwin-aarch64",
    "darwin-x86_64",
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
    "windows-x86_64",
  ]);
  for (const { url, signature } of Object.values(data.platforms)) {
    assert.match(
      url,
      /^https:\/\/github\.com\/owner\/name\/releases\/download\/v0\.0\.42\/.+\.(exe|app\.tar\.gz|AppImage|deb)$/,
    );
    assert.match(
      Buffer.from(signature, "base64").toString(),
      /\tversion:0\.0\.42/,
    );
  }
  manifests.get("x86_64-pc-windows-msvc").assets[0].signature = "";
  assert.throws(build, /unsigned/);
});
