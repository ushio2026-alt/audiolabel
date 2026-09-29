import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export async function collectArtifacts({ bundleDir, outputDir, extensions, version, target, sha, dirty = false, inPlace = false }) {
  const files = [];
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory() && !entry.name.endsWith(".app")) await visit(path);
      else if (entry.isFile() && extensions.some((extension) => entry.name.endsWith(extension))) files.push(path);
    }
  }
  await visit(bundleDir);
  for (const extension of extensions) {
    if (!files.some((file) => file.endsWith(extension))) throw new Error(`Missing required installer: ${extension}`);
  }
  if (new Set(files.map((file) => basename(file))).size !== files.length) throw new Error("Duplicate installer filenames.");
  // Check completeness before replacing the previous successful output.
  if (inPlace) outputDir = bundleDir;
  else {
    if (resolve(outputDir) === resolve(bundleDir)) throw new Error("Use inPlace for native bundle output.");
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
  }
  const checksums = [];
  const assets = [];
  const paths = [];
  for (const source of files.sort()) {
    const destination = inPlace ? source : join(outputDir, basename(source));
    if (!inPlace) await copyFile(source, destination);
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(destination)) { hash.update(chunk); size += chunk.length; }
    const digest = hash.digest("hex");
    checksums.push(`${digest}  ${basename(source)}`);
    assets.push({ name: basename(source), sha256: digest, size });
    paths.push(destination);
  }
  const sumsPath = join(outputDir, inPlace ? `SHA256SUMS-${target}.txt` : "SHA256SUMS.txt");
  const manifestPath = join(outputDir, inPlace ? `build-info-${target}.json` : "build-info.json");
  await writeFile(sumsPath, `${checksums.join("\n")}\n`);
  await writeFile(manifestPath, `${JSON.stringify({ version, target, sha, dirty, builtAt: new Date().toISOString(), assets }, null, 2)}\n`);
  return { paths: [...paths, sumsPath, manifestPath], manifestPath, outputDir };
}
