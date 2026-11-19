import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { codeServerPinOutputs, parseCodeServerPin, readCodeServerPin } from "./code-server-pin.mjs";

const SHA = "e".repeat(40);
const pinText = (pin) => JSON.stringify(pin, null, 2);

test("the committed pin names a GitHub repository and a full commit sha", () => {
  const pin = readCodeServerPin();
  assert.equal(pin.repo, "coder/code-server");
  assert.match(pin.ref, /^[0-9a-f]{40}$/);
});

test("a pin parses with LF or CRLF line endings", () => {
  const text = pinText({ repo: "coder/code-server", ref: SHA });
  const expected = { repo: "coder/code-server", ref: SHA };
  assert.deepEqual(parseCodeServerPin(text), expected);
  assert.deepEqual(parseCodeServerPin(text.replaceAll("\n", "\r\n")), expected);
});

test("a pin whose ref is not a full lowercase commit sha is refused", () => {
  for (const ref of ["main", "v4.99.4", SHA.slice(0, 12), SHA.toUpperCase(), `${SHA}\n`, 7]) {
    assert.throws(
      () => parseCodeServerPin(pinText({ repo: "coder/code-server", ref })),
      /full lowercase commit sha/,
      JSON.stringify(ref),
    );
  }
});

test("a pin whose repo is not a GitHub owner/name is refused", () => {
  for (const repo of [
    "https://github.com/coder/code-server",
    "coder",
    "coder/code-server/docs",
    "coder/..",
    "../code-server",
    "",
  ]) {
    assert.throws(
      () => parseCodeServerPin(pinText({ repo, ref: SHA })),
      /GitHub owner\/name/,
      repo,
    );
  }
});

test("a pin that is not exactly a repo and a ref is refused", () => {
  for (const text of [
    "",
    "[]",
    "null",
    pinText({ repo: "coder/code-server" }),
    pinText({ repo: "coder/code-server", ref: SHA, branch: "main" }),
  ]) {
    assert.throws(() => parseCodeServerPin(text), /code-server-docs\.json/, text);
  }
});

test("the CLI appends the pin to GITHUB_OUTPUT as the checkout's repository, ref and URL", () => {
  const out = join(mkdtempSync(join(tmpdir(), "code-server-pin-")), "output");
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("./code-server-pin.mjs", import.meta.url))],
    {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: out },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const pin = readCodeServerPin();
  assert.equal(readFileSync(out, "utf8"), codeServerPinOutputs(pin));
  assert.equal(
    codeServerPinOutputs({ repo: "coder/code-server", ref: SHA }),
    `repository=coder/code-server\nref=${SHA}\nrepo_url=https://github.com/coder/code-server\n`,
  );
});
