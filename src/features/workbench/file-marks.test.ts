import { expect, it } from "vitest";
import { markRows, type FileMarks } from "./file-marks";

it("collapses each group independently while preserving counts and other appearances of a file", () => {
  const files = ["both", "plain"].map(id => ({ id, name: id, path: id, sourceId: "local" }));
  const [review, done] = ["review", "done"].map(id => ({ id, name: id, icon: "tag" }));
  const marks: FileMarks = { assignments: { both: ["review", "done"] }, definitions: [review, done], images: [] };
  const collapsed = new Set(["review", "unmarked"]);
  expect(markRows(files, marks, true, undefined, collapsed)).toEqual([
    { key: "review", mark: review, count: 1 },
    { key: "done", mark: done, count: 1 },
    { key: "done:both", file: files[0] },
    { key: "unmarked", count: 1 },
  ]);
  expect(markRows(files, marks, true, "review", collapsed)).toEqual([{ key: "review", mark: review, count: 1 }]);
  expect(markRows(files, marks, false, undefined, collapsed).map(row => row.key)).toEqual(["both", "plain"]);
});
