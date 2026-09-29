import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { h1Of, pageDeltas, parseLimit, parseOutDir, routes, titleOf } from "./parity-crawl.mjs";

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "parity-crawl.mjs");
const run = promisify(execFile);

async function page(dir, route) {
  const pageDir = path.join(dir, route);
  await mkdir(pageDir, { recursive: true });
  await writeFile(path.join(pageDir, "index.html"), "<html></html>");
}

test("parseLimit accepts --limit N and --limit=N, defaulting to no limit", () => {
  assert.equal(parseLimit(["--limit", "50"]), 50);
  assert.equal(parseLimit(["--limit=50"]), 50);
  assert.equal(parseLimit([]), Number.POSITIVE_INFINITY);
});

test("parseLimit rejects a missing or non-numeric value instead of comparing zero routes", () => {
  // Number(undefined) is NaN and slice(0, NaN) is empty, so the old parse
  // silently compared nothing and reported success.
  assert.throws(() => parseLimit(["--limit"]), /positive integer/);
  assert.throws(() => parseLimit(["--limit", "abc"]), /positive integer/);
  assert.throws(() => parseLimit(["--limit", "0"]), /positive integer/);
  assert.throws(() => parseLimit(["--limit=1.5"]), /positive integer/);
});

test("parseOutDir accepts --out-dir DIR and --out-dir=DIR, defaulting to the app's out/", () => {
  assert.equal(parseOutDir(["--out-dir", "/tmp/export"]), "/tmp/export");
  assert.equal(parseOutDir(["--out-dir=/tmp/export"]), "/tmp/export");
  assert.match(parseOutDir([]), /out$/);
  assert.throws(() => parseOutDir(["--out-dir"]), /directory path/);
});

test("routes prunes the skip list only at the out/ root, not at depth", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "parity-crawl-"));
  await page(dir, "");
  await page(dir, "api"); // root skip dir
  await page(dir, path.join("_next", "static")); // root skip dir
  await page(dir, path.join("reference", "api")); // corpus section, must survive
  await page(dir, "404"); // build artifact
  const found = (await routes(dir)).toSorted();
  assert.deepEqual(found, ["", "reference/api"]);
});

const pageHtml = (title, h1) =>
  `<html><head><title>${title}</title></head><body><h1>${h1}</h1></body></html>`;

test("pageDeltas reports h1 and title drift and matches identical pages", () => {
  assert.deepEqual(pageDeltas("r", pageHtml("T", "H"), pageHtml("T", "H")), []);
  assert.deepEqual(pageDeltas("r", pageHtml("T", "Local"), pageHtml("T", "Prod")), [
    { route: "r", kind: "h1", local: "Local", prod: "Prod" },
  ]);
  // Title-only drift used to pass silently: titleOf existed but was never called.
  assert.deepEqual(pageDeltas("r", pageHtml("Local title", "H"), pageHtml("Prod title", "H")), [
    { route: "r", kind: "title", local: "Local title", prod: "Prod title" },
  ]);
  // A side with no title (or h1) is not a delta.
  assert.deepEqual(pageDeltas("r", "<h1>H</h1>", pageHtml("T", "H")), []);
});

test("h1Of and titleOf read the text a browser shows, not the raw markup", () => {
  assert.equal(h1Of('<h1 class="x">Install <code>coder</code>\n  CLI</h1>'), "Install coder CLI");
  // An attribute value containing ">" ended the old tag-stripping pattern early.
  assert.equal(h1Of('<h1 data-note="a > b">Heading</h1>'), "Heading");
  // A tag split across a comment survived the old single-pass strip.
  assert.equal(h1Of("<h1><scr<!-- -->ipt>Text</h1>"), "ipt>Text");
  assert.equal(titleOf("<title>Tips &amp; tricks | Coder</title>"), "Tips & tricks | Coder");
  assert.equal(h1Of("<p>No heading</p>"), null);
  assert.equal(h1Of("<h1>  </h1>"), null);
});

test("the crawl exits nonzero when zero routes would be compared", async () => {
  const empty = await mkdtemp(path.join(os.tmpdir(), "parity-crawl-empty-"));
  await assert.rejects(run(process.execPath, [scriptPath, "--out-dir", empty]), (error) => {
    assert.notEqual(error.code, 0);
    assert.match(String(error.stderr), /no routes to compare/);
    return true;
  });
});

test("the crawl exits nonzero on an invalid --limit", async () => {
  const empty = await mkdtemp(path.join(os.tmpdir(), "parity-crawl-limit-"));
  await assert.rejects(
    run(process.execPath, [scriptPath, "--limit", `--out-dir=${empty}`]),
    (error) => {
      assert.notEqual(error.code, 0);
      assert.match(String(error.stderr), /positive integer/);
      return true;
    },
  );
});
