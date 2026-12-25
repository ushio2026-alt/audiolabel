import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../lib.mjs";

test("desktop client commands are registered and allowed in the main window", () => {
  const read = path => readFileSync(join(root, path), "utf8");
  const client = read("src/lib/desktop.ts") + read("src/features/updates/update-client.ts");
  const build = read("src-tauri/build.rs");
  const main = read("src-tauri/src/main.rs");
  const handlers = main.match(/generate_handler!\[([\s\S]*?)\]/)?.[1] ?? "";
  const permissions = new Set(JSON.parse(read("src-tauri/capabilities/main.json")).permissions);
  const failures = [];
  const commands = [...client.matchAll(/invoke(?:<[^>]*>)?\(\s*"([a-z_]+)"/g)].map(match => match[1]);
  assert.ok(commands.length > 0, "client command inventory must not be empty");
  for (const command of new Set(commands)) {
    if (!handlers.split(/\s*,\s*/).map(value => value.trim().split("::").at(-1)).includes(command)) failures.push(`${command}: missing handler`);
    if (!build.includes(`"${command}"`)) failures.push(`${command}: missing app manifest command`);
    if (!permissions.has(`allow-${command.replaceAll("_", "-")}`)) failures.push(`${command}: main window not allowed`);
  }
  assert.deepEqual(failures, []);
});
