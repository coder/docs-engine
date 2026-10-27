// The offline export never loads coder.com's consent manager or tag manager,
// whatever the environment it is built in. These tests pin the three things
// that keep it that way: the helpers analytics-check.mjs runs over `out/`, the
// build's environment, and the app's own source.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  GTM_CONTAINER_ID,
  GTM_SCRIPT_URL,
  OSANO_SCRIPT_URL,
  consentBootstrapScript,
} from "@coder/docs-config";
import { findAnalyticsMarkers } from "./analytics-check-helpers.mjs";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.dirname(scriptsDir);
const run = promisify(execFile);

test("a page with none of the tags has no markers", () => {
  const html =
    '<html><head><script src="/_next/static/a.js"></script></head><body>' +
    '<a href="https://coder.com/">coder.com</a></body></html>';
  assert.deepEqual(findAnalyticsMarkers(html), []);
});

test("the consent bootstrap the public site renders is caught", () => {
  const html = `<html><head><script id="consent-mode">${consentBootstrapScript()}</script></head></html>`;
  const markers = findAnalyticsMarkers(html);
  assert.ok(markers.includes('id="consent-mode"'), markers.join(", "));
  assert.ok(markers.includes(new URL(GTM_SCRIPT_URL).host), markers.join(", "));
  assert.ok(markers.includes(GTM_CONTAINER_ID), markers.join(", "));
});

test("Osano's script and the cookie preferences control are caught", () => {
  assert.deepEqual(findAnalyticsMarkers(`<script src="${OSANO_SCRIPT_URL}"></script>`), [
    new URL(OSANO_SCRIPT_URL).host,
  ]);
  assert.deepEqual(
    findAnalyticsMarkers(
      '<button type="button" data-cookie-preferences="">Cookie preferences</button>',
    ),
    ["data-cookie-preferences"],
  );
});

async function makeOut(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "analytics-check-test-"));
  for (const [name, html] of Object.entries(files)) {
    const file = path.join(dir, "out", name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, html);
  }
  return dir;
}

test("analytics-check.mjs passes an export with no tags", async () => {
  const dir = await makeOut({ "index.html": "<html></html>", "a/index.html": "<html></html>" });
  try {
    const { stdout } = await run(process.execPath, [
      path.join(scriptsDir, "analytics-check.mjs"),
      dir,
    ]);
    assert.match(stdout, /2 page\(s\) checked/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("analytics-check.mjs fails an export that carries a tag, naming the page", async () => {
  const dir = await makeOut({
    "index.html": "<html></html>",
    "install/index.html": `<script src="${OSANO_SCRIPT_URL}"></script>`,
  });
  try {
    await assert.rejects(
      run(process.execPath, [path.join(scriptsDir, "analytics-check.mjs"), dir]),
      (error) => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /install\/index\.html: cmp\.osano\.com/);
        return true;
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("turbo never hands DOCS_ANALYTICS to the offline build", async () => {
  const raw = await readFile(path.join(appDir, "..", "..", "turbo.json"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  // Strict mode is what strips a variable the task does not list.
  assert.notEqual(config.envMode, "loose");
  assert.equal(config.globalPassThroughEnv, undefined);
  const task = config.tasks["@coder/offlinedocs#build"];
  assert.ok(!task.env.includes("DOCS_ANALYTICS"));
  assert.equal(task.passThroughEnv, undefined);
});

const ANALYTICS_EXPORTS = [
  "analyticsEnabled",
  "consentBootstrapScript",
  "OSANO_SCRIPT_URL",
  "GTM_SCRIPT_URL",
  "OsanoScript",
  "CookiePreferencesButton",
  "DOCS_ANALYTICS",
];

test("the offline app's source names none of the analytics exports", async () => {
  const offenders = [];
  for (const dir of ["app", "lib"]) {
    const entries = await readdir(path.join(appDir, dir), { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) continue;
      const file = path.join(entry.parentPath, entry.name);
      const text = await readFile(file, "utf8");
      for (const name of ANALYTICS_EXPORTS) {
        if (text.includes(name)) offenders.push(`${path.relative(appDir, file)}: ${name}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
