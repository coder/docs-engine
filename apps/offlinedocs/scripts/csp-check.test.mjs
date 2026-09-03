// Fixture-based test for csp-check.mjs itself: the helpers are unit tested
// in csp-check-helpers.test.mjs, but nothing else exercised the CLI's own
// wiring (argument handling, vercel.json/out/ reading, exit codes).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "csp-check.mjs");
const run = promisify(execFile);

const CSP = "script-src 'self' 'unsafe-inline'; object-src 'none'";
const STRICT_CSP = "script-src 'self'; object-src 'none'";

async function makeAppDir(csp) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "csp-check-test-"));
  await writeFile(
    path.join(dir, "vercel.json"),
    JSON.stringify({
      headers: [
        {
          source: "/(.*)",
          headers: [{ key: "Content-Security-Policy", value: csp }],
        },
      ],
    }),
  );
  return dir;
}

test("csp-check.mjs exits 0 for a page whose scripts are covered by script-src", async () => {
  const dir = await makeAppDir(CSP);
  try {
    await mkdir(path.join(dir, "out"), { recursive: true });
    await writeFile(
      path.join(dir, "out", "index.html"),
      '<html><body><script src="/a.js"></script></body></html>',
    );
    const { stdout } = await run(process.execPath, [scriptPath, dir]);
    assert.match(stdout, /1 page\(s\), 1 script\(s\) checked/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("csp-check.mjs exits 1 and reports a violation for an inline script the policy does not cover", async () => {
  const dir = await makeAppDir(STRICT_CSP);
  try {
    await mkdir(path.join(dir, "out"), { recursive: true });
    await writeFile(
      path.join(dir, "out", "index.html"),
      "<html><body><script>alert(1)</script></body></html>",
    );
    await assert.rejects(run(process.execPath, [scriptPath, dir]), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stdout + error.stderr, /not permitted by script-src/);
      assert.match(error.stdout + error.stderr, /sha256-/);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("csp-check.mjs fails clearly when out/ is missing", async () => {
  const dir = await makeAppDir(CSP);
  try {
    await assert.rejects(run(process.execPath, [scriptPath, dir]), (error) => {
      assert.notEqual(error.code, 0);
      assert.match(error.stdout + error.stderr, /out.*is missing|run `next build`/);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
