import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { apiRouteLines } from "./api-routes.mjs";

const fixturePath = fileURLToPath(new URL("../fixtures/openapi/swagger.json", import.meta.url));
const script = fileURLToPath(new URL("./api-routes.mjs", import.meta.url));

test("each operation page is one line: its route, a tab, and its method and path", async () => {
  const lines = await apiRouteLines(JSON.parse(await readFile(fixturePath, "utf8")));
  assert.ok(lines.includes("reference/api/users/get-user-by-name\tGET /api/v2/users/{user}"));
  assert.ok(lines.every((line) => /^reference\/api\/[a-z0-9]+\/[^\t]+\t[A-Z]+ \/\S*$/.test(line)));
});

test("the command prints the lines for the Swagger document it is given", async () => {
  const lines = await apiRouteLines(JSON.parse(await readFile(fixturePath, "utf8")));
  const { stdout } = await promisify(execFile)(process.execPath, [script, fixturePath]);
  assert.equal(stdout, lines.map((line) => `${line}\n`).join(""));
});

test("the command refuses to run without exactly one file", async () => {
  await assert.rejects(promisify(execFile)(process.execPath, [script]), (error) => {
    assert.equal(error.code, 2);
    assert.match(error.stderr, /usage: node scripts\/api-routes\.mjs <swagger\.json>/);
    return true;
  });
});
