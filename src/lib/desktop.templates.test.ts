import { expect, it, vi } from "vitest";

it("allows deleting a revision merely shown as the fallback in a new workspace", async () => {
  vi.resetModules();
  const { client } = await import("./desktop");
  const original = (await client.listTemplates!())[0];
  await client.saveTemplate!({ ...original, name: "Second revision" }, original.revision ?? 1);
  await client.activateTemplate!("new-unbound-workspace", []);
  const remaining = await client.deleteTemplate!({ id: original.id, revision: original.revision ?? 1 });
  expect(remaining).not.toContainEqual(original);
});

it("preserves explicitly bound revisions even after their workspace closes", async () => {
  vi.resetModules();
  const { client } = await import("./desktop");
  const original = (await client.listTemplates!())[0];
  const next = await client.saveTemplate!({ ...original, name: "Bound revision" }, original.revision ?? 1);
  const reference = { id: next.id, revision: next.revision ?? 1 };
  expect(await client.activateTemplate!("bound-workspace", [], reference)).toMatchObject({ bound: true, template: next });
  await client.retainLocal!([], []);
  await expect(client.deleteTemplate!(reference)).rejects.toThrow("模板修订正在使用");
  expect(await client.activateTemplate!("bound-workspace", [])).toMatchObject({ bound: true, template: next });
});
