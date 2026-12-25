import { expect, it } from "vitest";
import { translate, setLocale, getLocale } from "./index";
import { english } from "./en";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
it("changes display language without modifying parameters or stored annotation values", () => {
  expect(translate("关闭工作区 {0}", "en", ["录音_你好.wav"])).toBe(
    "Close workspace 录音_你好.wav",
  );
  expect(translate("请填写标注词", "en")).toBe("Enter Label.");
  expect(translate("修改标注 2已保存", "en")).toBe("Edit annotation 2 saved");
  expect(translate("my custom label", "en")).toBe("my custom label");
  setLocale("en");
  expect(getLocale()).toBe("en");
  setLocale("zh-CN");
  expect(translate("视图", "zh-CN")).toBe("视图");
});
it("provides English translations for all statically referenced UI messages", () => {
  const missing = new Set<string>();
  for (const file of readdirSync("src", { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".tsx")) continue;
    const sf = ts.createSourceFile(
      file,
      readFileSync(`src/${file}`, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        n.expression.getText(sf) === "t" &&
        n.arguments[0] &&
        ts.isStringLiteral(n.arguments[0]) &&
        !english[n.arguments[0].text]
      )
        missing.add(n.arguments[0].text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  expect([...missing]).toEqual([]);
});

it("translates bundled template labels while leaving stored option values untouched", () => {
  const template = JSON.parse(
    readFileSync("config/templates/wake-word.json", "utf8"),
  );
  for (const field of template.fields) {
    expect(english[field.label]).toBeTruthy();
    for (const option of field.options ?? [])
      expect(english[option.label]).toBeTruthy();
  }
});

it("translates startup configuration errors while preserving the field path", () => {
  expect(translate("配置文件无效，原文件已保留，本次使用默认配置；配置不符合 schema：/annotationExport/unexpected (additionalProperties)", "en")).toBe(
    "Invalid settings file. The original is preserved; defaults are used for this session. Settings do not match the schema: /annotationExport/unexpected (additionalProperties)",
  );
});
