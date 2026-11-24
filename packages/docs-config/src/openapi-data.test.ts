import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { openApiDataDir, openApiDataFile } from "./openapi-data.js";

test("a version's data file sits in the app's generated openapi directory", () => {
  const app = path.join("/srv", "app");
  assert.equal(openApiDataDir(app), path.join(app, ".generated", "openapi"));
  assert.equal(openApiDataFile(app, "2.38"), path.join(app, ".generated", "openapi", "2.38.json"));
});

test("an id that would leave the directory is refused", () => {
  for (const id of ["", "../x", "a/b", "a\\b", "."]) {
    assert.throws(() => openApiDataFile("/srv/app", id), /data id/);
  }
});
