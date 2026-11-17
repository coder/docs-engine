import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { maskCommands } from "./mask-deployments.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const STORE = "https://abc123.private.blob.vercel-storage.com";
const OTHER = "https://other.example.com";

const manifest = {
  items: {
    line_2_30: { id: "2.30", sha: SHA, deployment: `${STORE}/versions/2.30/${SHA}` },
    "tag_2-30-1": { id: "2.30.1", sha: SHA, deployment: `${STORE}/versions/2.30.1/${SHA}` },
    dev_main: { id: "main", sha: SHA, deployment: OTHER },
    support: { "2.30": "mainline" },
    mainline: "2.30",
    banner: { enabled: false },
  },
};

const cli = fileURLToPath(new URL("./mask-deployments.mjs", import.meta.url));

function runCli(input) {
  return spawnSync(process.execPath, [cli], {
    input,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
  });
}

test("emits one mask per distinct deployment host, in first-seen order", () => {
  assert.deepEqual(maskCommands(manifest), [
    "::add-mask::abc123.private.blob.vercel-storage.com",
    "::add-mask::other.example.com",
  ]);
});

test("ignores items without a string deployment", () => {
  assert.deepEqual(
    maskCommands({ items: { a: { id: "x" }, b: { deployment: 42 }, c: null, d: "2.30" } }),
    [],
  );
  assert.deepEqual(maskCommands({ items: {} }), []);
});

test("refuses a manifest without items and an unparseable deployment, without echoing it", () => {
  assert.throws(() => maskCommands({}), /no items/);
  assert.throws(
    () => maskCommands({ items: { line_2_30: { deployment: "not a url secret-host" } } }),
    (error) => /line_2_30/.test(error.message) && !error.message.includes("secret-host"),
  );
});

test("the CLI prints only mask lines for the manifest on stdin", () => {
  const result = runCli(JSON.stringify(manifest));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const lines = result.stdout.split("\n");
  assert.equal(lines.pop(), "");
  assert.equal(lines.length, 2);
  for (const line of lines) assert.match(line, /^::add-mask::[a-z0-9.-]+$/);
});

test("the CLI fails on input that is not JSON and prints nothing to stdout", () => {
  const result = runCli("not json");
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});
