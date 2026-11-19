import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { git, readVersion, run } from "../lib.mjs";
import { verifyRef } from "../verify-ref.mjs";
import { collectArtifacts } from "../artifacts.mjs";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "audiolabel-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "src-tauri"));
  writeFileSync(join(cwd, "package.json"), '{"version":"0.0.3"}');
  writeFileSync(join(cwd, "package-lock.json"), '{"version":"0.0.3","packages":{"":{"version":"0.0.3"}}}');
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"0.0.3"}');
  writeFileSync(join(cwd, "Cargo.toml"), '[workspace.package]\nversion = "0.0.3"\n');
  const g = (...args) => git(["-c", "user.name=Packaging test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], cwd);
  g("init", "--initial-branch=main");
  g("add", ".");
  g("commit", "-m", "fixture");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  return { cwd, g, verify: (event, ref) => verifyRef({ cwd, event, ref }) };
}

test("main version tag is accepted, including annotated tags", (t) => {
  const { g, verify } = fixture(t);
  g("tag", "-a", "v0.0.3", "-m", "release");
  assert.deepEqual(verify("push", "refs/tags/v0.0.3"), { version: "0.0.3", sha: g("rev-parse", "HEAD") });
});

test("a lightweight tag on a main ancestor remains releasable", (t) => {
  const { g, verify } = fixture(t);
  const original = g("rev-parse", "HEAD");
  g("tag", "v0.0.3");
  g("commit", "--allow-empty", "-m", "next main commit");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  g("checkout", "--detach", original);
  assert.equal(verify("push", "refs/tags/v0.0.3").sha, original);
});

test("tag on an unmerged branch is rejected", (t) => {
  const { g, verify } = fixture(t);
  g("checkout", "-b", "feature/unmerged");
  g("commit", "--allow-empty", "-m", "unmerged");
  g("tag", "v0.0.3");
  assert.throws(() => verify("push", "refs/tags/v0.0.3"), /merge-base/);
});

test("manual packaging accepts main and rejects another branch or tag", (t) => {
  const { verify } = fixture(t);
  assert.equal(verify("workflow_dispatch", "refs/heads/main").version, "0.0.3");
  for (const ref of ["refs/heads/feature/test", "refs/tags/v0.0.3"]) assert.throws(() => verify("workflow_dispatch", ref), /must run from main/);
});

test("mismatched release tag and unexpected events fail closed", (t) => {
  const { verify } = fixture(t);
  for (const ref of ["refs/tags/v0.0.4", "refs/tags/v0.0.3-beta.1", "refs/heads/main"]) assert.throws(() => verify("push", ref), /Expected version tag/);
  assert.throws(() => verify("pull_request", "refs/heads/main"), /Unsupported/);
});

test("tag must identify exactly the source under test", (t) => {
  const { g, verify } = fixture(t);
  g("tag", "v0.0.3");
  g("commit", "--allow-empty", "-m", "different checkout");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.throws(() => verify("push", "refs/tags/v0.0.3"), /does not point/);
});

test("divergent application and lockfile versions stop packaging", (t) => {
  const { cwd } = fixture(t);
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"0.0.4"}');
  assert.throws(() => readVersion(cwd), /must agree/);
});

test("Tauri resolves the package manifest relative to its config and still detects version drift", (t) => {
  const { cwd } = fixture(t);
  writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), '{"version":"../package.json"}');
  assert.equal(readVersion(cwd), "0.0.3");
  writeFileSync(join(cwd, "Cargo.toml"), '[workspace.package]\nversion = "0.0.4"\n');
  assert.throws(() => readVersion(cwd), /must agree/);
});

test("a failed subprocess prevents subsequent packaging work", () => {
  let reachedBundle = false;
  assert.throws(() => {
    run(process.execPath, ["-e", "process.exit(7)"], { stdio: "pipe" });
    reachedBundle = true;
  }, /failed \(7\)/);
  assert.equal(reachedBundle, false);
});

test("installer collection requires every format before replacing prior output", async (t) => {
  const { cwd } = fixture(t);
  const bundleDir = join(cwd, "bundle");
  const outputDir = join(cwd, "out");
  mkdirSync(bundleDir);
  mkdirSync(outputDir);
  writeFileSync(join(bundleDir, "AudioLabel.deb"), "deb");
  writeFileSync(join(outputDir, "previous.deb"), "previous");
  const options = { bundleDir, outputDir, extensions: [".deb", ".AppImage"], version: "0.0.3", target: "linux", sha: "fixture" };
  await assert.rejects(collectArtifacts(options), /Missing required installer/);
  assert.equal(readFileSync(join(outputDir, "previous.deb"), "utf8"), "previous");
  writeFileSync(join(bundleDir, "AudioLabel.AppImage"), "image");
  writeFileSync(join(bundleDir, "unrelated.txt"), "do not publish");
  await collectArtifacts(options);
  const sums = readFileSync(join(outputDir, "SHA256SUMS.txt"), "utf8");
  assert.ok(sums.includes(`${createHash("sha256").update("image").digest("hex")}  AudioLabel.AppImage`));
  assert.throws(() => readFileSync(join(outputDir, "previous.deb")));
  assert.throws(() => readFileSync(join(outputDir, "unrelated.txt")));
  assert.equal(JSON.parse(readFileSync(join(outputDir, "build-info.json"), "utf8")).version, "0.0.3");
});


test("application releases accept stable versions without restricting major or minor numbers", t => {
  const { cwd } = fixture(t);
  const setVersion = version => {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({version}));
    writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({version, packages:{"":{version}}}));
    writeFileSync(join(cwd, "src-tauri/tauri.conf.json"), JSON.stringify({version}));
    writeFileSync(join(cwd, "Cargo.toml"), `[workspace.package]\nversion = "${version}"\n`);
  };
  for (const version of ["0.0.0", "0.0.9", "0.0.10", "0.1.0", "1.0.0", "2.3.4"]) {
    setVersion(version);
    assert.equal(readVersion(cwd), version);
  }
  for (const version of ["0.0.01", "01.0.0", "1.01.0", "0.0.9-beta.1", "1.2"]) {
    setVersion(version);
    assert.throws(() => readVersion(cwd), /MAJOR\.MINOR\.PATCH/);
  }
});
