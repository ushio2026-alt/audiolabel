import { expect, it } from "vitest";
import { conditionInput } from "./condition-input";
import type { Field } from "../../lib/contracts";
const base: Field = {
  key: "field",
  label: "字段",
  kind: "text",
  default: "",
  required: false,
  options: [],
};
it("offers yes and no for the empty options arrays serialized by Rust", () => {
  for (const kind of ["boolean", "tristate"] as const) {
    expect(conditionInput({ ...base, kind, default: "no" })).toMatchObject({
      options: [
        { value: "yes", label: "是" },
        { value: "no", label: "否" },
      ],
      initialValue: "no",
    });
  }
});
it("omits the unannotated action from equality without changing meaningful stored values", () => {
  expect(
    conditionInput({
      ...base,
      kind: "select",
      options: [
        { value: "", label: "未标注" },
        { value: "quiet", label: "安静" },
      ],
    }),
  ).toMatchObject({
    options: [{ value: "quiet", label: "安静" }],
    initialValue: "quiet",
  });
});
it("keeps text, empty enums and historical columns editable and provides bounded suggestions", () => {
  expect(
    conditionInput(
      { ...base, default: "你好", suggestions: ["你好", "测试"] },
      ["历史标注", ""],
    ),
  ).toEqual({
    options: [],
    initialValue: "",
    suggestions: ["你好", "测试", "历史标注"],
  });
  expect(conditionInput(undefined, ["历史值"]).suggestions).toEqual(["历史值"]);
  expect(conditionInput({ ...base, kind: "select" }).options).toEqual([]);
  expect(
    conditionInput(
      base,
      Array.from({ length: 1000 }, (_, i) => String(i)),
    ).suggestions,
  ).toHaveLength(100);
});
