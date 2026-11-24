import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { openApiDataFile } from "@coder/docs-config";
import { createOpenApiDataLoader } from "./data.js";

async function appWith(files: Record<string, string>): Promise<string> {
  const app = await mkdtemp(path.join(tmpdir(), "openapi-data-"));
  for (const [id, text] of Object.entries(files)) {
    const file = openApiDataFile(app, id);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return app;
}

test("reads a version's data, once, and gives undefined for a version without any", async (t) => {
  const app = await appWith({ "2.38": '{"operations":{}}' });
  t.after(() => rm(app, { recursive: true, force: true }));
  const load = createOpenApiDataLoader(app, (versionId) => versionId);
  const first = load("2.38");
  assert.equal(load("2.38"), first);
  assert.deepEqual(await first, { operations: {} });
  assert.equal(await load("2.37"), undefined);
  assert.equal(await load(undefined), undefined);
});

test("maps every version to one file when told to", async (t) => {
  const app = await appWith({ docs: '{"operations":{"a":{}}}' });
  t.after(() => rm(app, { recursive: true, force: true }));
  const load = createOpenApiDataLoader(app, () => "docs");
  assert.deepEqual(await load("2.38"), { operations: { a: {} } });
  assert.equal(load(undefined), load("2.38"));
});

test("a file that is not JSON fails rather than reading as no data", async (t) => {
  const app = await appWith({ main: "not json" });
  t.after(() => rm(app, { recursive: true, force: true }));
  await assert.rejects(createOpenApiDataLoader(app, () => "main")(undefined), SyntaxError);
});
