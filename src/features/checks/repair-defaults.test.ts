// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { defaults, makeRow } from "../../lib/annotation";
import type { Row } from "../../lib/contracts";
import { defaultCheckOptions, type CheckResult } from "./checks-session";
import { RepairSession } from "./repair-session";

it("batch-repairs matching headers with missing/empty values so reopened rows can be edited", async () => {
  vi.resetModules();
  const { client, checkFile } = await import("../../lib/desktop");
  const { template } = await client.bootstrap();
  const reference = { id: template.id, revision: template.revision! };
  const options = { ...defaultCheckOptions, templateFormat: true };
  const issues: CheckResult[] = [];
  const originals = new Map<string, Row>();
  for (const fileId of ["missing", "empty"]) {
    const row: Row = { ...defaults(template), start_sec: "0.000000123", end_sec: "1.000000123", duration_sec: "1.000000000", note: "历史备注", mixed_voice: "yes" };
    row.machine_wake_response = "";
    if (fileId === "missing") delete row.machine_wake_response;
    const saved = await client.saveLabels(fileId, "0", [row], reference);
    originals.set(fileId, row);
    expect(() => makeRow(template, row, Number(row.start_sec), Number(row.end_sec), 8, 48000)).toThrow("布尔值无效");
    const report = await checkFile(fileId, reference, options);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0].kind).toBe("template-format");
    issues.push({ ...report.issues[0], fileId, fileName: fileId, revision: saved.document.revision });
  }
  const session = new RepairSession(issues, reference, client.planAnnotationRepair!,
    (id, ref, plan) => client.repairAnnotationFormat!(id, ref, plan.revision));
  await session.prepare();
  expect(session.getSnapshot()).toMatchObject({ phase: "confirm", added: [], removed: [] });
  for (const [id, row] of originals) expect((await client.openAudio(id)).document?.rows).toEqual([row]);
  await session.confirm();
  expect(session.getSnapshot()).toMatchObject({ phase: "done", completed: 2 });
  for (const [fileId, original] of originals) {
    const { document } = await client.openAudio(fileId);
    if (!document) throw new Error("Expected repaired document");
    expect(document.rows[0]).toEqual({ ...original, machine_wake_response: "no" });
    const edited = makeRow(template, { ...document.rows[0], note: "修改备注" }, Number(original.start_sec), Number(original.end_sec), 8, 48000);
    const saved = await client.saveLabels(fileId, document.revision, [edited], reference);
    expect(saved.document.rows[0]).toMatchObject({ start_sec: original.start_sec, note: "修改备注", mixed_voice: "yes" });
    expect((await checkFile(fileId, reference, options)).issues).toEqual([]);
  }
  session.dispose();
});
