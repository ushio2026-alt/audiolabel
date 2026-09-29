import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectArtifacts } from "../artifacts.mjs";
import { platforms } from "../lib.mjs";
import { findRelease, validateReleaseAssets } from "../release.mjs";

test("draft lookup paginates release lists instead of the published-only tag endpoint", async () => {
  const draft = { id: 42, draft: true, tag_name: "v0.0.0" };
  const paths = [];
  const found = await findRelease(async (path) => {
    paths.push(path);
    return paths.length === 1 ? Array.from({ length: 100 }, (_, i) => ({ tag_name: `v1.0.${i}` })) : [draft];
  }, "v0.0.0");
  assert.equal(found, draft);
  assert.deepEqual(paths, ["/releases?per_page=100&page=1", "/releases?per_page=100&page=2"]);
});

test("missing release lookup stops at the last page", async () => {
  let calls = 0;
  assert.equal(await findRelease(async () => { calls++; return []; }, "v0.0.0"), null);
  assert.equal(calls, 1);
});

function releaseFixture() {
  const release = { draft: true, assets: [] };
  const manifests = new Map();
  for (const spec of Object.values(platforms)) for (const target of spec.targets) {
    const assets = spec.extensions.map((ext) => ({ name: `AudioLabel-${target}${ext}`, size: 3, sha256: "a".repeat(64) }));
    manifests.set(target, { target, version: "0.0.0", sha: "b".repeat(40), dirty: false, assets });
    release.assets.push(...assets.map((asset) => ({ ...asset, digest: `sha256:${asset.sha256}` })),
      { name: `SHA256SUMS-${target}.txt` }, { name: `build-info-${target}.json` });
  }
  return { release, manifests, source: { version: "0.0.0", sha: "b".repeat(40) } };
}

test("only a complete draft with matching provenance can be published", () => {
  const { release, manifests, source } = releaseFixture();
  assert.doesNotThrow(() => validateReleaseAssets(release, manifests, source));
  release.draft = false;
  assert.throws(() => validateReleaseAssets(release, manifests, source), /immutable/);
});

test("missing targets, installer corruption, stale source and unexpected assets block publication", () => {
  const changes = [
    ({ manifests }) => manifests.delete("x86_64-apple-darwin"),
    ({ release }) => release.assets.splice(0, 1),
    ({ release }) => { release.assets[0].size = 4; },
    ({ release }) => { release.assets[0].digest = `sha256:${"c".repeat(64)}`; },
    ({ manifests }) => { manifests.values().next().value.sha = "c".repeat(40); },
    ({ manifests }) => { manifests.values().next().value.dirty = true; },
    ({ release }) => release.assets.push({ name: "private.log" }),
  ];
  for (const change of changes) {
    const fixture = releaseFixture();
    change(fixture);
    assert.throws(() => validateReleaseAssets(fixture.release, fixture.manifests, fixture.source));
  }
});

test("CI hashes native installer paths without making an out copy or including unrelated files", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "audiolabel-native-artifacts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundleDir = join(root, "bundle");
  await mkdir(join(bundleDir, "nsis"), { recursive: true });
  const installer = join(bundleDir, "nsis", "AudioLabel.exe");
  await writeFile(installer, "exe");
  await writeFile(join(bundleDir, "internal.txt"), "not an asset");
  const artifacts = await collectArtifacts({ bundleDir, outputDir: join(root, "out"), extensions: [".exe"], version: "0.0.0", target: "x86_64-pc-windows-msvc", sha: "b".repeat(40), inPlace: true });
  assert.equal(artifacts.paths[0], installer);
  assert.equal(artifacts.paths.length, 3);
  assert.ok(!(await readdir(root)).includes("out"));
  const manifest = JSON.parse(await readFile(artifacts.manifestPath, "utf8"));
  assert.equal(manifest.assets[0].size, 3);
  assert.match(manifest.assets[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(await readFile(installer, "utf8"), "exe");
});
