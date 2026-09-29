import { build } from "vite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const output = await mkdtemp(join(tmpdir(), "audiolabel-shortcuts-"));
try {
  for (const [platform, triple] of Object.entries({
    macos: "aarch64-apple-darwin",
    windows: "x86_64-pc-windows-msvc",
    linux: "x86_64-unknown-linux-gnu",
  })) {
    process.env.TAURI_ENV_TARGET_TRIPLE = triple;
    await build({
      build: { outDir: join(output, platform) },
      plugins: [
        {
          name: "verify-target-shortcuts",
          generateBundle() {
            const files = [...this.getModuleIds()].filter((id) =>
              /\/config\/shortcuts\/.*\.json$/.test(id),
            );
            if (files.length !== 1 || !files[0].endsWith(`/${platform}.json`))
              throw new Error(
                `Unexpected shortcuts bundled: ${files.join(", ")}`,
              );
            console.log(`Verified ${platform}: only ${platform}.json bundled`);
          },
        },
      ],
    });
  }
} finally {
  await rm(output, { recursive: true, force: true });
}
