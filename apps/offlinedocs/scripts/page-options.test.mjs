// The offline export never shows the feedback row or its button: it passes neither option and its build never sees DOCS_FEEDBACK.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test("turbo never hands DOCS_FEEDBACK to the offline build", async () => {
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  const task = config.tasks["@coder/offlinedocs#build"];
  assert.ok(!task.env.includes("DOCS_FEEDBACK"));
  assert.equal(task.passThroughEnv, undefined);
});

test("the offline app's source names neither feedback option nor component", async () => {
  const offenders = [];
  for (const dir of ["app", "lib"]) {
    const entries = await readdir(path.join(appDir, dir), { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) continue;
      const file = path.join(entry.parentPath, entry.name);
      const text = await readFile(file, "utf8");
      if (/feedback/i.test(text)) offenders.push(path.relative(appDir, file));
    }
  }
  assert.deepEqual(offenders, []);
});
