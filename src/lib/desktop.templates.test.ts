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

it("confirms closed bindings as a batch, blocks open workspaces and reopens unbound", async () => {
  vi.resetModules();
  const { client } = await import("./desktop");
  const original = (await client.listTemplates!())[0];
  const first = { id: original.id, revision: original.revision ?? 1 };
  const saved = await client.saveTemplate!({ ...original, name: "Second" }, first.revision);
  const second = { id: saved.id, revision: saved.revision! };
  const current = await client.saveTemplate!({ ...original, name: "Third" }, second.revision);
  await client.activateTemplate!("archive", [], first);
  await client.activateTemplate!("live", [], second);
  await client.retainLocal!([], ["live"]);
  const { token } = await client.templateUsage!();
  await expect(client.deleteTemplate!([first, second], token)).rejects.toThrow("正在使用");
  expect(await client.listTemplates!()).toHaveLength(3);
  await client.activateTemplate!("live", [], { id: current.id, revision: current.revision! });
  await expect(client.deleteTemplate!([first, second], token)).rejects.toThrow("重新确认");
  expect(await client.deleteTemplate!([first, second], (await client.templateUsage!()).token)).toEqual([current]);
  expect(await client.activateTemplate!("archive", [])).toMatchObject({ bound: false });
  expect(await client.activateTemplate!("live", [])).toMatchObject({ bound: true, template: current });
});

it("reports the source paths of each workspace and rejects stale detail requests", async () => {
  vi.resetModules();
  const { client } = await import("./desktop");
  const original = (await client.listTemplates!())[0];
  const ref = { id: original.id, revision: original.revision ?? 1 };
  const active = JSON.stringify(["/audio"]);
  await client.activateTemplate!(JSON.stringify(["/file.wav", "/file2.wav"]), [], ref);
  await client.activateTemplate!(active, [], ref);
  const before = await client.templateUsage!();
  await client.retainLocal!([], [active]);
  await expect(client.templateWorkspaceDetails!(before.token)).rejects.toThrow("重新确认");
  const details = await client.templateWorkspaceDetails!((await client.templateUsage!()).token);
  expect(details).toEqual([
    { ...ref, paths: ["/file.wav", "/file2.wav"], total: 2, open: false, current: false },
    { ...ref, paths: ["/audio"], total: 1, open: true, current: true },
  ]);
});
