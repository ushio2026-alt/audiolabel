import type { Template } from "../../lib/contracts";
import { describe, expect, it } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { defaults, makeRow } from "../../lib/annotation";
import {
  fieldSuggestions,
  removeTemplateGroup,
  fieldError,
  labelFor,
  parseTemplate,
  templateChanges,
} from "./template-model";
import { matchesStatistics } from "../statistics/statistics-session";
const template = () => parseTemplate(raw);
it("supplies legacy note suggestions without changing defaults or custom choices", () => {
  const note = template().fields.find((f) => f.key === "note")!;
  delete note.suggestions;
  expect(fieldSuggestions(note)).toEqual(["唤醒过程中机器运动自噪", "唤醒过程中背景有杂音"]);
  expect(note.default).toBe("");
  expect(note.suggestions).toBeUndefined();
  expect(fieldSuggestions({ ...note, suggestions: [] })).toHaveLength(2);
  expect(fieldSuggestions({ ...note, suggestions: ["自定义备注"] })).toEqual(["自定义备注"]);
  expect(fieldSuggestions({ ...note, key: "custom" })).toEqual([]);
});
describe("template import and annotation contract", () => {
  it("upgrades v1 without changing fields or stored values", () => {
    const legacy = {
      ...raw,
      schemaVersion: 1,
      ui: undefined,
      revision: undefined,
      presentation: undefined,
    };
    const next = parseTemplate(legacy);
    expect(next.schemaVersion).toBe(4);
    expect(next.fields).toEqual(raw.fields);
    expect(next.ui?.groups.map((g) => g.id)).toEqual([
      "content",
      "audio",
      "notes",
    ]);
    expect(
      next.ui?.groups[0].items.find((i) => i.field === "speaker_type")?.widget,
    ).toBe("radio");
    expect(next.ui?.groups[1].items.every((i) => i.span === "auto")).toBe(true);
    expect(parseTemplate(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });
  it("round-trips optional group headings without changing stored fields", () => {
    const next = template();
    next.ui!.groups[0].showHeading = true;
    const parsed = parseTemplate(JSON.parse(JSON.stringify(next)));
    expect(parsed.ui!.groups[0].showHeading).toBe(true);
    expect(parsed.fields).toEqual(raw.fields);
    expect(() =>
      parseTemplate({
        ...next,
        ui: { groups: [{ ...next.ui!.groups[0], showHeading: "yes" }] },
      }),
    ).toThrow();
  });
  it("switches compatible controls and groups without changing the saved row", () => {
    const next = template(),
      row = defaults(next);
    const before = makeRow(next, row, 0, 1, 2, 16000);
    next.ui!.groups[0].items.find((i) => i.field === "speaker_type")!.widget =
      "radio";
    next.ui!.groups[0].items.reverse();
    next.fields[1].label = "新显示名称";
    expect(makeRow(parseTemplate(next), row, 0, 1, 2, 16000)).toEqual(before);
  });
  it("rejects duplicate/reserved fields, missing group references and incompatible widgets", () => {
    for (const mutate of [
      (t: ReturnType<typeof template>) => {
        t.fields[0].key = "start_sec";
      },
      (t: ReturnType<typeof template>) => {
        t.ui!.groups[0].items[0].field = "absent";
      },
      (t: ReturnType<typeof template>) => {
        t.ui!.groups[0].items[0].widget = "checkbox";
      },
      (t: ReturnType<typeof template>) => {
        t.fields[1].options!.push(t.fields[1].options![0]);
      },
      (t: ReturnType<typeof template>) => {
        t.ui!.groups[0].items.pop();
      },
    ]) {
      const next = template();
      mutate(next);
      expect(() => parseTemplate(next)).toThrow();
    }
  });
  it("keeps old blank values, uses defaults only for new rows, and reads a configured primary label", () => {
    const next = template();
    next.fields[0].required = false;
    next.presentation = { primaryField: "speaker_type" };
    const historical = {
      ...defaults(next),
      wake_word: "",
      quiet_voice_low_snr: "",
      unknown: "keep",
      start_sec: "0.000000001",
      end_sec: "1.000000001",
      duration_sec: "1",
    };
    expect(
      makeRow(
        next,
        historical,
        Number(historical.start_sec),
        Number(historical.end_sec),
        2,
        16000,
      ),
    ).toEqual(historical);
    expect(defaults(next).wake_word).toBe("大头大头");
    expect(labelFor(next, historical)).toBe("成年男");
  });
  it("supports required drafts with empty defaults and rejects incomplete annotation saves", () => {
    const next = template();
    next.fields[0].default = "";
    expect(parseTemplate(next)).toBeDefined();
    expect(() => makeRow(next, defaults(next), 0, 1, 2, 16000)).toThrow(
      "请填写",
    );
  });
  it("validates multi choice values and selection counts without treating false as missing", () => {
    const f = {
      key: "tags",
      label: "标签",
      kind: "multiselect" as const,
      required: true,
      default: "[]",
      minItems: 2,
      options: [
        { value: 'a,\t"', label: "甲" },
        { value: "b", label: "乙" },
      ],
    };
    expect(fieldError(f, JSON.stringify(['a,\t"', "b"]))).toBeUndefined();
    expect(fieldError(f, '["b"]')).toContain("数量");
    expect(fieldError(f, '["b","b"]')).toContain("重复");
    expect(fieldError({ ...f, required: false }, "")).toBeDefined();
    expect(fieldError({ ...f, kind: "boolean" }, "no")).toBeUndefined();
  });
  it("reports data changes but ignores display-only edits", () => {
    const next = template();
    next.fields[0].label = "名称";
    expect(templateChanges(template(), next)).toEqual([]);
    next.fields[0].key = "phrase";
    expect(templateChanges(template(), next)).toHaveLength(2);
  });
  it("filters sets by exact membership, independent of ordering or substrings", () => {
    const row = { tags: '["ab","c"]' };
    expect(
      matchesStatistics(row, [
        { field: "tags", operator: "containsAny", value: '["a"]' },
      ]),
    ).toBe(false);
    expect(
      matchesStatistics(row, [
        { field: "tags", operator: "containsAll", value: '["c","ab"]' },
      ]),
    ).toBe(true);
    expect(
      matchesStatistics(row, [
        { field: "tags", operator: "setEquals", value: '["c","ab"]' },
      ]),
    ).toBe(true);
    expect(
      matchesStatistics({ tags: "broken" }, [
        { field: "tags", operator: "containsAny", value: '["broken"]' },
      ]),
    ).toBe(false);
  });
});

it("removes a nonempty group without dropping fields or their presentation", () => {
  const original = template();
  original.ui!.groups[0].items[0].showLabel = false;
  const next = removeTemplateGroup(original, original.ui!.groups[0].id);
  expect(next.ui!.groups.length).toBe(original.ui!.groups.length - 1);
  expect(next.fields).toEqual(original.fields);
  expect(
    parseTemplate(next)
      .ui!.groups.flatMap((g) => g.items)
      .find((i) => i.field === original.ui!.groups[0].items[0].field)
      ?.showLabel,
  ).toBe(false);
  expect(original.ui!.groups).toHaveLength(3);
  while (next.ui!.groups.length > 1)
    Object.assign(next, removeTemplateGroup(next, next.ui!.groups[0].id));
  expect(removeTemplateGroup(next, next.ui!.groups[0].id)).toEqual(next);
});

it("migrates mixed legacy widths and label overrides without mutating the source", () => {
  const source = structuredClone(raw);
  const before = JSON.stringify(source);
  const parsed = parseTemplate(source);
  expect(parsed.ui!.groups[0].layout!.mode).toBe("single");
  expect(parsed.ui!.groups[1].layout!.mode).toBe("grid");
  expect(parsed.ui!.groups[1].layout!.maxColumns).toBe(2);
  expect(parsed.ui!.groups[0].items[0].span).toBe("full");
  expect(
    parsed
      .ui!.groups.flatMap((g) => g.items)
      .every((i) => i.width === undefined),
  ).toBe(true);
  expect(JSON.stringify(source)).toBe(before);
  expect(parseTemplate(parsed)).toEqual(parsed);
});
it("round-trips group layout and field overrides while rejecting invalid or unversioned layout", () => {
  const value = template();
  const group = value.ui!.groups[0];
  group.layout = {
    mode: "grid",
    maxColumns: 3,
    align: "center",
  };
  group.items[0] = { ...group.items[0], span: "auto", showLabel: false };
  group.items[1].labelPlacement = "left";
  const parsed = parseTemplate(JSON.parse(JSON.stringify(value)));
  expect(parsed).toEqual(value);
  expect(defaults(parsed)).toEqual(defaults(template()));
  for (const patch of [
    { maxColumns: 4 },
    { mode: "auto" },
    { labelAlign: "justify" },
    { controlAlign: "stretch" },
  ]) {
    expect(() =>
      parseTemplate({
        ...value,
        ui: {
          groups: [
            { ...group, layout: { ...group.layout, ...patch } },
            ...value.ui!.groups.slice(1),
          ],
        },
      }),
    ).toThrow();
  }
  expect(() => parseTemplate({ ...value, schemaVersion: 2 })).toThrow();
});

it("migrates v3 group internals into independent fields without changing saved data", () => {
  const source = structuredClone(raw) as unknown as Template;
  source.schemaVersion = 3;
  source.ui!.groups[0].layout = {
    mode: "auto",
    maxColumns: 3,
    labelPlacement: "top",
    labelAlign: "right",
    controlAlign: "center",
  };
  source.ui!.groups[0].items[0].labelPlacement = "left";
  source.ui!.groups[0].items[1].labelPlacement = "hidden";
  const before = JSON.stringify(source);
  const next = parseTemplate(source);
  expect(next.ui!.groups[0].layout).toEqual({
    mode: "grid",
    maxColumns: 3,
    align: "left",
  });
  expect(
    next.ui!.groups[0].items.map((i) => [
      i.labelPlacement,
      i.showLabel,
      i.contentAlign,
    ]),
  ).toEqual([
    ["left", true, "center"],
    ["top", false, "center"],
    ["top", true, "center"],
  ]);
  expect(defaults(next)).toEqual(defaults(source));
  expect(JSON.stringify(source)).toBe(before);
  const items = structuredClone(next.ui!.groups[0].items);
  for (const mode of ["single", "flow", "grid"] as const) {
    next.ui!.groups[0].layout!.mode = mode;
    expect(parseTemplate(next).ui!.groups[0].items).toEqual(items);
  }
  expect(parseTemplate(next)).toEqual(next);
  expect(() => parseTemplate({ ...next, schemaVersion: 3 })).toThrow();
});

it("round-trips per-field label width without changing the data schema and rejects invalid widths", () => {
  const value = template();
  value.ui!.groups[0].items[0].labelWidth = "auto";
  value.ui!.groups[0].items[1].labelWidth = 160;
  const parsed = parseTemplate(JSON.parse(JSON.stringify(value)));
  expect(parsed.ui!.groups[0].items.map(i => i.labelWidth).slice(0, 2)).toEqual(["auto", 160]);
  expect(parsed.fields).toEqual(value.fields);
  for (const width of [0, 31, 321, 100.5, "wide", null]) {
    const source = JSON.parse(JSON.stringify(value));
    source.ui.groups[0].items[0].labelWidth = width;
    expect(() => parseTemplate(source)).toThrow();
  }
});

it("defaults multiline labels above the control while retaining explicit layout", () => {
  const source = parseTemplate(raw);
  const item = source.ui!.groups[0].items[0];
  item.widget = "textarea";
  delete item.labelPlacement;
  expect(parseTemplate(source).ui!.groups[0].items[0].labelPlacement).toBe("top");
  item.labelPlacement = "left";
  expect(parseTemplate(source).ui!.groups[0].items[0].labelPlacement).toBe("left");
  item.widget = "input";
  delete item.labelPlacement;
  expect(parseTemplate(source).ui!.groups[0].items[0].labelPlacement).toBe("left");
});
