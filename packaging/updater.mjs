import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const targets = {
  "x86_64-pc-windows-msvc": { ".exe": "windows-x86_64" },
  "aarch64-apple-darwin": { ".app.tar.gz": "darwin-aarch64" },
  "x86_64-apple-darwin": { ".app.tar.gz": "darwin-x86_64" },
  "x86_64-unknown-linux-gnu": {
    ".AppImage": "linux-x86_64-appimage",
    ".deb": "linux-x86_64-deb",
  },
};

// Only the tag upload step receives the signing key. Never pass it on the command line.
export function signUpdates(manifest, paths, manifestPath, env = process.env) {
  if (
    !env.AUDIOLABEL_SIGNING_PRIVATE_KEY ||
    !env.AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD ||
    !env.AUDIOLABEL_UPDATER_PUBLIC_KEY
  ) {
    throw new Error(
      "Missing Tauri update signing keys. See packaging/README.md.",
    );
  }
  const signer = fileURLToPath(new URL("./sign-update.mjs", import.meta.url));
  const publicLine = Buffer.from(
    env.AUDIOLABEL_UPDATER_PUBLIC_KEY.trim(),
    "base64",
  )
    .toString()
    .split("\n")[1];
  const key = Buffer.from(publicLine ?? "", "base64");
  if (key.length !== 42) throw new Error("Invalid updater public key.");
  for (const ext of Object.keys(targets[manifest.target])) {
    const asset = manifest.assets.find((item) => item.name.endsWith(ext));
    const file = paths.find((path) => basename(path) === asset?.name);
    if (!file) throw new Error(`Missing updater package ${ext}`);
    execFileSync(process.execPath, [signer, manifest.version, file], {
      env: { ...env, GH_TOKEN: "", GITHUB_TOKEN: "" },
      stdio: "ignore",
    });
    const signature = readFileSync(`${file}.sig`, "utf8").trim();
    const [, line, comment] = Buffer.from(signature, "base64")
      .toString()
      .split("\n");
    if (
      !Buffer.from(line ?? "", "base64")
        .subarray(2, 10)
        .equals(key.subarray(2, 10)) ||
      !comment?.split("\t").includes(`version:${manifest.version}`)
    ) {
      throw new Error("Update signing key or version mismatch.");
    }
    asset.signature = signature;
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

export function updateManifest(manifests, repository, version, notes) {
  const platforms = {};
  for (const [target, formats] of Object.entries(targets)) {
    for (const [ext, platform] of Object.entries(formats)) {
      const asset = manifests
        .get(target)
        ?.assets.find((item) => item.name.endsWith(ext));
      if (
        !asset?.signature ||
        asset.size > 256 * 1024 * 1024 ||
        !/^[\w.-]+$/.test(asset.name)
      ) {
        throw new Error(`Invalid or unsigned update for ${platform}`);
      }
      platforms[platform] = {
        url: `https://github.com/${repository}/releases/download/v${version}/${asset.name}`,
        signature: asset.signature,
      };
    }
  }
  const data = JSON.stringify({ version, notes, platforms });
  if (Buffer.byteLength(data) > 512 * 1024)
    throw new Error("Update manifest too large.");
  return data;
}
