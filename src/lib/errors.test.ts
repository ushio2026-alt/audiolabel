import { expect, it } from "vitest";
import { errorText } from "./desktop";

it.each([
  [new Error("磁盘已满"), "磁盘已满"],
  [{ code: "Io", message: "权限不足" }, "权限不足"],
  ["设备不可用", "设备不可用"],
  [{ message: { message: "文件被占用" } }, "文件被占用"],
  [{ error: { message: "连接失败" } }, "连接失败"],
  [[{ message: "文件 A 失败" }, { message: "文件 B 失败" }], "文件 A 失败；文件 B 失败"],
])("extracts readable error text from %j", (value, expected) => {
  expect(errorText(value)).toBe(expected);
});
it("uses a readable fallback for absent, opaque or cyclic failures without dumping object data", () => {
  const cyclic = { cause: {} }; cyclic.cause = cyclic;
  for (const value of [undefined, null, {}, { message: "" }, { token: "private-value" }, cyclic]) {
    expect(errorText(value)).toBe("操作失败，未提供详细错误信息");
  }
});
