import { expect, it } from "vitest";
import { fileStatuses } from "./file-status";
it("uses the complete catalog frontier and distinguishes failed documents", () => {
  const files = ["a", "b", "c", "d"].map((id) => ({
    id,
    name: id,
    path: id,
    sourceId: "test",
  }));
  const result = fileStatuses(
    files,
    { a: 0, b: 2, c: 0, d: 0 },
    { c: "invalid TSV" },
  );
  expect(result).toEqual({
    a: "skipped",
    b: "annotated",
    c: "invalid",
    d: "pending",
  });
  expect(
    files.filter((f) => result[f.id] === "skipped").map((f) => f.id),
  ).toEqual(["a"]);
  expect(
    fileStatuses(files, { a: 0, b: 0, c: 0, d: 0 }, { c: "invalid TSV" }).a,
  ).toBe("pending");
});
