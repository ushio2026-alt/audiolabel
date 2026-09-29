import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { root, run, readVersion } from "./lib.mjs";

process.chdir(root);
try {
  const mode = process.argv[2];
  if (!["common", "native", "scripts"].includes(mode)) throw new Error("Usage: node packaging/check.mjs common|native|scripts");
  readVersion();
  if (mode === "scripts") {
    for (const dir of ["packaging", "packaging/tests"]) {
      for (const name of readdirSync(dir).filter((name) => name.endsWith(".mjs"))) run(process.execPath, ["--check", join(dir, name)]);
    }
    const schema = JSON.parse(readFileSync("node_modules/@tauri-apps/cli/config.schema.json", "utf8"));
    // Tauri's Rust-generated regex patterns include escapes disallowed by JS's u flag.
    const validate = new Ajv({ strict: false, allErrors: true, unicodeRegExp: false }).compile(schema);
    const base = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
    for (const platform of ["windows", "macos", "linux"]) {
      const config = JSON.parse(readFileSync(`packaging/tauri.${platform}.json`, "utf8"));
      if (!validate({ ...base, ...config, bundle: { ...base.bundle, ...config.bundle } })) throw new Error(`Invalid ${platform} bundle config: ${JSON.stringify(validate.errors)}`);
    }
    run(process.execPath, ["--test", ...readdirSync("packaging/tests").filter((name) => name.endsWith(".test.mjs")).sort().map((name) => join("packaging/tests", name))]);
  } else if (mode === "common") {
    for (const name of ["check:packaging", "check:types", "check:schemas", "test", "check:shortcut-bundles"]) run("npm", ["run", name]);
  } else {
    for (const name of ["check:rust-static", "check:rust-all", "check:rust-doc"]) run("npm", ["run", name]);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
