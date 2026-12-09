// The offline export never carries the feedback row or its endpoint; OFFLINE_EXPORT_REQUIRED=1 makes a missing export a failure, not a skip.
import { guardDomAssertions } from "@coder/docs-ui/test/assert-dom";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

guardDomAssertions();

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outDir = process.env.OFFLINE_EXPORT_DIR
  ? path.resolve(process.cwd(), process.env.OFFLINE_EXPORT_DIR)
  : path.join(appDir, "out");
const required = process.env.OFFLINE_EXPORT_REQUIRED === "1";

const entries = await readdir(outDir, { recursive: true, withFileTypes: true }).catch(
  () => undefined,
);
const files = (entries ?? [])
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name))
  .toSorted();
const pages = files.filter((file) => file.endsWith(".html"));
const scripts = files.filter((file) => file.endsWith(".js"));

if (required && pages.length === 0)
  throw new Error(
    `OFFLINE_EXPORT_REQUIRED is set but ${outDir} has no HTML pages; build the offline export first`,
  );
const skip = pages.length > 0 ? false : `no offline export at ${outDir}; build it first`;

test("no page in the offline export has a feedback row", { skip }, async () => {
  const offenders = [];
  for (const file of pages) {
    const { document: doc } = new JSDOM(await readFile(file, "utf8")).window;
    const found = doc.querySelector(
      "#docs-feedback, [data-feedback-slot], [data-feedback-button-slot]",
    );
    if (found !== null) offenders.push(path.relative(outDir, file));
  }
  assert.deepEqual(offenders, []);
});

test("nothing in the offline export references the feedback endpoint", { skip }, async () => {
  assert.ok(scripts.length > 0, "the export has scripts");
  const offenders = [];
  for (const file of [...pages, ...scripts]) {
    if ((await readFile(file, "utf8")).includes("/api/feedback"))
      offenders.push(path.relative(outDir, file));
  }
  assert.deepEqual(offenders, []);
});
