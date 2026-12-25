import { signUpdates, updateManifest } from "./updater.mjs";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { platforms, readVersion } from "./lib.mjs";

export const releaseTargets = Object.values(platforms).flatMap((platform) => platform.targets);

// GitHub's by-tag endpoint only returns published releases. Authenticated lists
// include drafts and must be paginated when retrying an older version.
export async function findRelease(api, tag) {
  for (let page = 1; ; page++) {
    const releases = await api(`/releases?per_page=100&page=${page}`);
    const release = releases.find((item) => item.tag_name === tag);
    if (release) return release;
    if (releases.length < 100) return null;
  }
}

export function validateReleaseAssets(release, manifests, { version, sha }) {
  if (!release.draft) throw new Error("Published releases are immutable; use a new version.");
  const expected = new Set();
  for (const target of releaseTargets) {
    const manifest = manifests.get(target);
    if (!manifest || manifest.target !== target || manifest.version !== version || manifest.sha !== sha || manifest.dirty !== false) {
      throw new Error(`Missing or mismatched build provenance: ${target}`);
    }
    const spec = Object.values(platforms).find((platform) => platform.targets.includes(target));
    if (!Array.isArray(manifest.assets) || manifest.assets.length !== spec.extensions.length) throw new Error(`Incomplete installers: ${target}`);
    for (const extension of spec.extensions) {
      if (manifest.assets.filter((asset) => asset.name.endsWith(extension)).length !== 1) throw new Error(`Missing installer ${extension}: ${target}`);
    }
    for (const asset of manifest.assets) {
      const uploaded = release.assets.find((item) => item.name === asset.name);
      if (expected.has(asset.name) || !uploaded || uploaded.size !== asset.size || !/^[a-f0-9]{64}$/.test(asset.sha256)) throw new Error(`Invalid release asset: ${asset.name}`);
      if (uploaded.digest && uploaded.digest !== `sha256:${asset.sha256}`) throw new Error(`Checksum mismatch: ${asset.name}`);
      expected.add(asset.name);
    }
    for (const name of [`SHA256SUMS-${target}.txt`, `build-info-${target}.json`]) {
      if (!release.assets.some((asset) => asset.name === name)) throw new Error(`Missing release asset: ${name}`);
      expected.add(name);
    }
  }
  if (release.assets.some((asset) => !expected.has(asset.name))) throw new Error("Release contains unexpected assets.");
}

async function main(mode) {
  if (!["prepare", "upload", "publish"].includes(mode)) throw new Error("Usage: node packaging/release.mjs prepare|upload|publish");
  const { GITHUB_ACTIONS, GITHUB_REPOSITORY: repository, GH_TOKEN: token, GITHUB_SHA: sha, GITHUB_REF: ref } = process.env;
  const version = readVersion();
  const tag = `v${version}`;
  if (GITHUB_ACTIONS !== "true" || ref !== `refs/tags/${tag}` || !/^[a-f0-9]{40}$/.test(sha ?? "")) throw new Error("Release writes require a verified GitHub Actions version tag.");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "") || !token) throw new Error("Missing GitHub repository or token.");
  const base = `https://api.github.com/repos/${repository}`;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  async function api(path, { method = "GET", body, accept, optional = false } = {}) {
    const response = await fetch(`${base}${path}`, {
      method, headers: { ...headers, ...(accept ? { Accept: accept } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000),
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${response.status}`);
    if (response.status === 204) return null;
    return accept ? response.text() : response.json();
  }
  let release = await findRelease(api, tag);
  if (release && !release.draft) throw new Error("Release is already published; refusing to replace existing binaries.");
  if (mode === "prepare") {
    const body = readFileSync(`docs/releases/${tag}.md`, "utf8").trim();
    if (body.length < 100) throw new Error("Release notes must describe new features, fixes and improvements.");
    const properties = { tag_name: tag, target_commitish: sha, name: `AudioLabel ${tag}`, body, draft: true, prerelease: false };
    release = release ? await api(`/releases/${release.id}`, { method: "PATCH", body: properties })
      : await api("/releases", { method: "POST", body: properties });
    console.log(`Draft release ready: ${tag}`);
    return;
  }
  if (!release) throw new Error("The shared checks must prepare a draft release first.");
  // The list endpoint is paginated; fetch it explicitly rather than trusting an embedded subset.
  release.assets = await api(`/releases/${release.id}/assets?per_page=100`);
  if (mode === "upload") {
    const paths = (process.env.ARTIFACT_PATHS ?? "").split(/\r?\n/).filter(Boolean);
    const manifest = JSON.parse(readFileSync(process.env.ARTIFACT_MANIFEST ?? "", "utf8"));
    if (manifest.sha !== sha || manifest.version !== version || manifest.dirty || !releaseTargets.includes(manifest.target)) throw new Error("Installer provenance does not match this release.");
    const expected = new Set([...manifest.assets.map((asset) => asset.name), `SHA256SUMS-${manifest.target}.txt`, `build-info-${manifest.target}.json`]);
    if (paths.length !== expected.size || new Set(paths.map((path) => basename(path))).size !== expected.size || paths.some((path) => !expected.has(basename(path)))) throw new Error("Upload list does not match the artifact manifest.");
    if (process.env.AUDIOLABEL_UPDATER_PUBLIC_KEY || process.env.TAURI_SIGNING_PRIVATE_KEY) {
      signUpdates(manifest, paths, process.env.ARTIFACT_MANIFEST);
    } else {
      console.warn("::warning::No updater signing keys configured. Only manual installation will be available.");
    }
    for (const path of paths) {
      const name = basename(path);
      const recorded = manifest.assets.find((asset) => asset.name === name);
      if (recorded) {
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(path)) hash.update(chunk);
        if (hash.digest("hex") !== recorded.sha256 || statSync(path).size !== recorded.size) throw new Error(`Artifact changed after packaging: ${name}`);
      }
      const previous = release.assets.find((asset) => asset.name === name);
      if (previous) await api(`/releases/assets/${previous.id}`, { method: "DELETE" });
      const url = new URL(release.upload_url.replace(/\{.*$/, ""));
      if (url.origin !== "https://uploads.github.com") throw new Error("Unexpected upload host.");
      url.searchParams.set("name", name);
      const response = await fetch(url, {
        method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Length": String(statSync(path).size) },
        body: createReadStream(path), duplex: "half", signal: AbortSignal.timeout(600_000),
      });
      if (!response.ok) throw new Error(`Upload failed for ${name}: HTTP ${response.status}`);
      console.log(`Uploaded ${name}`);
    }
  } else {
    const manifests = new Map();
    for (const target of releaseTargets) {
      const asset = release.assets.find((item) => item.name === `build-info-${target}.json`);
      if (!asset) throw new Error(`Missing manifest for ${target}`);
      manifests.set(target, JSON.parse(await api(`/releases/assets/${asset.id}`, { accept: "application/octet-stream" })));
    }
    // Retrying after a failed publish can leave the previous draft feed behind.
    const previous = release.assets.find(asset => asset.name === "latest.json");
    if (previous) {
      await api(`/releases/assets/${previous.id}`, { method: "DELETE" });
      release.assets = release.assets.filter(asset => asset.id !== previous.id);
    }
    validateReleaseAssets(release, manifests, { version, sha });
    if (process.env.AUDIOLABEL_UPDATER_PUBLIC_KEY || [...manifests.values()].some(m => m.assets.some(asset => asset.signature))) {
      const data = updateManifest(manifests, repository, version, release.body);
      const upload = new URL(release.upload_url.replace(/\{.*$/, ""));
      if (upload.origin !== "https://uploads.github.com") throw new Error("Unexpected upload host.");
      upload.searchParams.set("name", "latest.json");
      const response = await fetch(upload, { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: data, signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`Update manifest upload failed: HTTP ${response.status}`);
      const feed = await response.json();
      if (feed.size !== Buffer.byteLength(data) || feed.name !== "latest.json" ||
          (feed.digest && feed.digest !== `sha256:${createHash("sha256").update(data).digest("hex")}`)) {
        throw new Error("Uploaded update manifest mismatch.");
      }
      release.assets.push(feed);
    }
    await api(`/releases/${release.id}`, { method: "PATCH", body: { draft: false, make_latest: "true" } });
    console.log(`Published AudioLabel ${tag} with ${release.assets.length} verified assets.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
