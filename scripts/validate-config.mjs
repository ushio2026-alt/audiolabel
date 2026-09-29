import Ajv from "ajv";
import { readFileSync } from "node:fs";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const ajv = new Ajv({ allErrors: true });
for (const [schema, value] of [
  ["app", "config/defaults.json"],
  ["template", "config/templates/wake-word.json"],
]) {
  const validate = ajv.compile(read(`config/schemas/${schema}.schema.json`));
  if (!validate(read(value))) throw new Error(JSON.stringify(validate.errors));
  console.log(`${value}: valid`);
}

const appSchema = read("config/schemas/app.schema.json");
const validate = ajv.compile(appSchema);
const expected = Object.keys(appSchema.properties.shortcuts.properties).sort();
for (const platform of ["macos", "windows", "linux"]) {
  const shortcuts = read(`config/shortcuts/${platform}.json`).bindings;
  if (
    JSON.stringify(Object.keys(shortcuts).sort()) !== JSON.stringify(expected)
  )
    throw new Error(`${platform}: shortcut actions differ from schema`);
  if (!validate({ ...read("config/defaults.json"), shortcuts }))
    throw new Error(JSON.stringify(validate.errors));
  console.log(`${platform} shortcut defaults: valid`);
}
