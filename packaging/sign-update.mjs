// One short-lived process per asset. Use the CLI's in-process API so the OS
// command line never contains the key or password. The parent discards output.
import { run } from "@tauri-apps/cli";
const [version, file] = process.argv.slice(2);
const key = process.env.AUDIOLABEL_SIGNING_PRIVATE_KEY?.trim();
const password = process.env.AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD ?? "";
delete process.env.AUDIOLABEL_SIGNING_PRIVATE_KEY;
delete process.env.AUDIOLABEL_SIGNING_PRIVATE_KEY_PASSWORD;
if (!version || !file || !key) process.exit(1);
try {
  await run([
    "signer",
    "sign",
    "--private-key",
    key,
    "--password",
    password,
    "--app-version",
    version,
    file,
  ]);
} catch {
  process.exitCode = 1;
}
