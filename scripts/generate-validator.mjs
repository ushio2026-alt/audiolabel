import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
for (const name of ["app", "template"]) {
  const schema = JSON.parse(
    readFileSync(`config/schemas/${name}.schema.json`, "utf8"),
  );
  const ajv = new Ajv({ allErrors: true, code: { source: true, esm: true } });
  let code = standaloneCode(ajv, ajv.compile(schema));
  // Ajv's runtime helper is bundled as an ESM import by Vite.
  code = code.replace(
    /const (func\d+) = require\("ajv\/dist\/runtime\/ucs2length"\).default;/g,
    'import $1 from "ajv/dist/runtime/ucs2length";',
  );
  if (/\brequire\(/.test(code)) throw new Error("Unbundled Ajv runtime helper");
  mkdirSync("src/lib/generated", { recursive: true });
  writeFileSync(
    `src/lib/generated/${name === "app" ? "config" : name}-validator.js`,
    code,
  );
}
