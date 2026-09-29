import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import raw from "../../../config/templates/wake-word.json";
import { TooltipProvider } from "../../components/ui/controls";
import { defaults } from "../../lib/annotation";
import type { Row, Template } from "../../lib/contracts";
import { TemplateFields } from "./TemplateFields";
import { parseTemplate } from "./template-model";

function render(template: Template, row: Row = defaults(template)) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <TemplateFields template={template} row={row} onChange={() => {}} />
    </TooltipProvider>,
  );
}

describe("template form choices", () => {
  it("omits the empty Unlabeled option stored in the legacy environment field", () => {
    const legacy = structuredClone(raw);
    const environment = legacy.fields.find(
      (f) => f.key === "acoustic_environment",
    )!;
    environment.required = false;
    environment.options!.unshift({ value: "", label: "未标注" });
    const template = parseTemplate({
      ...legacy,
      schemaVersion: 1,
      ui: undefined,
    });
    // The UI must also handle an old backend snapshot without a restart/reparse.
    const loaded = parseTemplate(raw);
    loaded.fields.find((f) => f.key === "acoustic_environment")!.options =
      environment.options;
    expect(render(loaded)).not.toContain("未标注");
    expect(
      template.fields.find((f) => f.key === "acoustic_environment")?.options,
    ).toEqual(
      raw.fields.find((f) => f.key === "acoustic_environment")?.options,
    );
    const html = render(template, {
      ...defaults(template),
      acoustic_environment: "",
    });
    expect(html).not.toContain("未标注");
    expect(html.match(/role="radio"/g)).toHaveLength(7);
  });
  it("renders only configured radio choices, even when a historical value is empty", () => {
    const template = parseTemplate(raw);
    const row = {
      ...defaults(template),
      speaker_type: "",
      quiet_voice_low_snr: "",
    };
    const html = render(template, row);
    expect(html).not.toContain("未标注");
    expect(html.match(/role="radio"/g)).toHaveLength(7);
    expect(html).toContain('aria-checked="mixed"');
    expect(row.speaker_type).toBe("");
    expect(row.quiet_voice_low_snr).toBe("");
  });
  it("retains an explicitly configured empty option and a nonempty historical value", () => {
    const template = parseTemplate(raw);
    template.fields[1].required = false;
    template.fields[1].options!.push({
      value: "",
      label: "不适用（显式配置）",
    });
    expect(render(template)).toContain("不适用（显式配置）");
    const html = render(template, {
      ...defaults(template),
      speaker_type: "旧类别",
    });
    expect(html).toContain("旧类别（历史值）");
    expect(html).not.toContain("未标注");
  });
  it("does not introduce an empty radio choice when changing a nullable checkbox to radio", () => {
    const template = parseTemplate(raw);
    template.ui!.groups[1].items.find(
      (i) => i.field === "quiet_voice_low_snr",
    )!.widget = "radio";
    const html = render(template);
    expect(html.match(/role="radio"/g)).toHaveLength(9);
    expect(html).not.toContain("未标注");
  });
  it("shows group headings only when the template explicitly enables them", () => {
    const template = parseTemplate(raw);
    expect(render(template)).not.toContain("<h3");
    template.ui!.groups[0].showHeading = true;
    expect(render(template)).toContain("<h3>标注内容</h3>");
  });
});

it("keeps accessible control names when field labels are hidden", () => {
  const template = parseTemplate(raw);
  template.ui!.groups.forEach((g) =>
    g.items.forEach((i) => (i.labelPlacement = "hidden")),
  );
  const html = render(template);
  expect(html).not.toContain('class="template-field-label"');
  expect(html).toContain('aria-label="标注词"');
  expect(html).toContain('aria-label="包含其他人声"');
  expect(html).toContain("包含其他人声");
});

it("keeps help on a separate full-width row and associates it with the control", () => {
  const template = parseTemplate(raw);
  const f = { ...template.fields[0], description: "请填写听到的内容" };
  template.fields = [f];
  template.ui = {
    groups: [
      {
        id: "form",
        label: "表单",
        items: [{ field: f.key, widget: "input", labelPlacement: "top" }],
      },
    ],
  };
  const html = render(template);
  expect(html.indexOf(f.description)).toBeLessThan(html.indexOf("<input"));
  const helpId = html.match(
    /<small id="([^"]+)" class="template-field-help muted"/,
  )?.[1];
  expect(helpId).toBeTruthy();
  expect(html).toContain(`aria-describedby="${helpId}"`);
  expect(html).toContain('aria-required="true"');
  for (const placement of ["left", "hidden"] as const) {
    template.ui.groups[0].items[0].labelPlacement = placement;
    const rendered = render(template);
    expect(rendered.indexOf(f.description)).toBeGreaterThan(
      rendered.indexOf("<input"),
    );
    expect(rendered).toContain(`aria-label="${f.label}"`);
    expect(rendered).toContain('aria-required="true"');
    if (placement === "hidden") {
      expect(rendered).not.toContain('class="template-field-label"');
      expect(rendered).toContain(">必填</small>");
    }
  }
});
it("preserves field label positions and row values across group layout changes", () => {
  const template = parseTemplate(raw);
  template.ui!.groups[0].items[0].labelPlacement = "top";
  const row = defaults(template),
    before = JSON.stringify(row);
  for (const mode of ["single", "grid", "flow"] as const) {
    template.ui!.groups[0].layout!.mode = mode;
    const html = render(template, row);
    expect(html).toContain('data-placement="top"');
    expect(html).toContain(`value="${row[template.fields[0].key]}"`);
    expect(JSON.stringify(row)).toBe(before);
  }
});
