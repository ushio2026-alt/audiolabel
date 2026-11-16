import { expect, it } from "vitest";
import { client } from "../../lib/desktop";
import { defaults, makeRow } from "../../lib/annotation";
it("records demo changes only after a successful save, including duplicates and edits", async () => {
  const boot = await client.bootstrap(), id = "history-preview-test";
  const row = makeRow(boot.template, defaults(boot.template), 1, 2, 8, 16000);
  const added = await client.saveLabels(id, "preview-0", [row, row]);
  expect(added.activity?.[0].changes).toMatchObject({before:0,after:2,added:{count:2},removed:{count:0}});
  const removed = await client.saveLabels(id, added.document.revision, [row]);
  expect(removed.activity?.[0].changes).toMatchObject({before:2,after:1,added:{count:0},removed:{count:1}});
  const edited = await client.saveLabels(id, removed.document.revision, [{...row,note:"new note"}]);
  const details = edited.activity![0].changes!;
  expect(details.added.rows[0].fields[0]).toMatchObject({key:"note",value:"new note"});
  expect(details.removed.rows[0].fields[0]).toMatchObject({key:"note",value:""});
  await expect(client.saveLabels(id,"stale",[])).rejects.toThrow();
  expect((await client.bootstrap()).activity).toEqual(edited.activity);
});
