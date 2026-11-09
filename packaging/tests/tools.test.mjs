import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadVerifiedTool } from "../tools.mjs";

const bytes = Buffer.from("verified tool");
const asset = { name: "tool", repository: "tauri-apps/binary-releases", assetId: 1, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "AudioLabel tool download "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, "tool"), wait: async () => {} };
}

test("tool download retries 504, validates the bytes, and reuses verified cache", async t => {
  const item = fixture(t); let requests = 0;
  const fetcher = async () => ++requests === 1 ? new Response("gateway", { status: 504 }) : new Response(bytes);
  await downloadVerifiedTool(asset, item.file, { fetcher, wait: item.wait });
  assert.equal(requests, 2);
  assert.deepEqual(readFileSync(item.file), bytes);
  await downloadVerifiedTool(asset, item.file, { fetcher: () => { throw new Error("cache must avoid network"); } });
  assert.deepEqual(readdirSync(item.dir), ["tool"]);
});

test("tool API credentials are not forwarded to the official asset CDN", async t => {
  const item = fixture(t); const requests = [];
  await downloadVerifiedTool(asset, item.file, { token: "test-token", fetcher: async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1 ? new Response(null, { status: 302, headers: { location: "https://release-assets.githubusercontent.com/tool" } }) : new Response(bytes);
  } });
  assert.equal(requests[0].options.headers.Authorization, "Bearer test-token");
  assert.equal(requests[1].options.headers, undefined);
  assert.equal(requests[1].options.redirect, "error");
});

test("tool download rejects untrusted redirects without following them", async t => {
  const item = fixture(t); let requests = 0;
  await assert.rejects(downloadVerifiedTool(asset, item.file, { wait: item.wait, fetcher: async () => {
    requests += 1;
    return new Response(null, { status: 302, headers: { location: "https://example.invalid/tool" } });
  } }), /Unexpected tool download redirect/);
  assert.equal(requests, 1);
  assert.deepEqual(readdirSync(item.dir), []);
});

for (const invalid of [Buffer.from("wrong content"), Buffer.alloc(1024)]) {
  test(`invalid tool bytes (${invalid.length}) do not replace an existing file`, async t => {
    const item = fixture(t); let requests = 0;
    writeFileSync(item.file, "previous cache");
    await assert.rejects(downloadVerifiedTool(asset, item.file, { wait: item.wait, fetcher: async () => { requests += 1; return new Response(invalid); } }), /pinned/);
    assert.equal(requests, 1);
    assert.equal(readFileSync(item.file, "utf8"), "previous cache");
    assert.deepEqual(readdirSync(item.dir), ["tool"]);
  });
}

test("tool download stops on permanent HTTP failure and bounds transient retries", async t => {
  const item = fixture(t);
  for (const [status, expected] of [[404, 1], [504, 4]]) {
    let requests = 0;
    await assert.rejects(downloadVerifiedTool(asset, item.file, { wait: item.wait, fetcher: async () => { requests += 1; return new Response(null, { status }); } }), /Tool download failed/);
    assert.equal(requests, expected);
    assert.deepEqual(readdirSync(item.dir), []);
  }
});

test("transport errors retry before committing verified bytes", async t => {
  const item = fixture(t); let requests = 0;
  await downloadVerifiedTool(asset, item.file, { wait: item.wait, fetcher: async () => {
    if (++requests === 1) throw new TypeError("fetch failed");
    return new Response(bytes);
  } });
  assert.equal(requests, 2);
  assert.deepEqual(readFileSync(item.file), bytes);
});
