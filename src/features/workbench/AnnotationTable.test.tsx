import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnnotationTable } from "./AnnotationTable";
import { TooltipProvider } from "../../components/ui/controls";
import type { Template } from "../../lib/contracts";
import type { Condition } from "../statistics/statistics-session";
const template: Template = {
  schemaVersion: 1,
  id: "test",
  name: "test",
  minimumDurationMs: 1,
  timePrecision: 3,
  fields: ["speaker", "environment", "note"].map((key) => ({
    key,
    label: key,
    kind: "text",
    required: false,
    default: "",
  })),
};
function render(conditions?: Condition[], bound = true) {
  const noop = () => {};
  return renderToStaticMarkup(
    <TooltipProvider>
      <AnnotationTable
        rows={[
          {
            start_sec: "0",
            end_sec: "1",
            duration_sec: "1",
            speaker: "A",
            environment: "quiet",
            note: "first",
            legacy: "yes",
          },
          {
            start_sec: "1",
            end_sec: "2",
            duration_sec: "1",
            speaker: "A",
            environment: "noisy",
            note: "second",
            legacy: "no",
          },
        ]}
        template={{ ...template, revision: 37 }}
        onChooseTemplate={bound ? undefined : noop}
        statisticsConditions={conditions}
        selected={null}
        disabled={false}
        canAdd={true}
        onSelect={noop}
        onEdit={noop}
        onAdd={noop}
        onDelete={noop}
        onClose={noop}
      />
    </TooltipProvider>,
  );
}
it("highlights only matching cells in rows satisfying all conditions", () => {
  const html = render([
    { field: "speaker", value: "A" },
    { field: "environment", value: "quiet" },
  ]);
  expect(html.match(/<th[^>]*data-statistics-field="true"/g)).toHaveLength(2);
  expect(html.match(/<td[^>]*data-statistics-match="true"/g)).toHaveLength(2);
  const rows = html.match(/<tr[^>]*>.*?<\/tr>/g)!;
  expect(rows[1]).toContain('data-statistics-match="true"');
  expect(rows[2]).not.toContain("data-statistics-match");
  expect(html).not.toMatch(/<tr[^>]*data-statistics-match/);
});
it("clears all highlights without conditions and exposes an active historical column", () => {
  expect(render()).not.toContain("data-statistics-");
  expect(render([])).not.toContain("data-statistics-");
  const html = render([{ field: "legacy", value: "yes" }]);
  expect(html).toContain(">legacy</th>");
  expect(html.match(/<td[^>]*data-statistics-match="true"/g)).toHaveLength(1);
});

it("shows the bound revision or the template chooser even with existing rows", () => {
  const unbound = render(undefined, false);
  expect(unbound).toContain('aria-label="选择标注模板"');
  expect(unbound).not.toContain("test · r37");
  const bound = render();
  expect(bound).toContain('aria-label="已应用模板 test · r37"');
  expect(bound).not.toContain('aria-label="选择标注模板"');
});
