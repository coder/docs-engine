import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkPinOnMain,
  codeServerPinOutputs,
  parseCodeServerPin,
  readCodeServerPin,
} from "./code-server-pin.mjs";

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

const cli = fileURLToPath(new URL("./code-server-pin.mjs", import.meta.url));

test("the CLI appends the pin to GITHUB_OUTPUT as the checkout's repository, ref and URL", () => {
  const dir = mkdtempSync(join(tmpdir(), "code-server-pin-"));
  try {
    const out = join(dir, "output");
    execFileSync(process.execPath, [cli], {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: out },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pin = readCodeServerPin();
    assert.equal(readFileSync(out, "utf8"), codeServerPinOutputs(pin));
    assert.equal(
      codeServerPinOutputs({ repo: "coder/code-server", ref: SHA }),
      `repository=coder/code-server\nref=${SHA}\nrepo_url=https://github.com/coder/code-server\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A repository whose `main` has two commits, and a third commit on a side branch only. */
function pinRepo() {
  const repo = mkdtempSync(join(tmpdir(), "code-server-pin-repo-"));
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const commit = (message) => {
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      message,
    );
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const first = commit("first");
  const onMain = commit("second");
  git("checkout", "-q", "-b", "side", first);
  const offMain = commit("side");
  git("checkout", "-q", "main");
  return { repo, onMain, offMain, remove: () => rmSync(repo, { recursive: true, force: true }) };
}

test("a pinned commit on main passes the reachability check", () => {
  const { repo, onMain, remove } = pinRepo();
  try {
    assert.doesNotThrow(() => checkPinOnMain({ cwd: repo, ref: onMain, main: "main" }));
  } finally {
    remove();
  }
});

test("a pinned commit that is not reachable from main fails the check", () => {
  const { repo, offMain, remove } = pinRepo();
  try {
    assert.throws(
      () => checkPinOnMain({ cwd: repo, ref: offMain, main: "main" }),
      /not reachable from main/,
    );
  } finally {
    remove();
  }
});

test("a pinned commit that is not in the checkout, or no main to check it against, fails the check", () => {
  const { repo, onMain, remove } = pinRepo();
  try {
    assert.throws(
      () => checkPinOnMain({ cwd: repo, ref: SHA, main: "main" }),
      /could not be fetched/,
    );
    assert.throws(
      () => checkPinOnMain({ cwd: repo, ref: onMain, main: "origin/main" }),
      /no origin\/main/,
    );
  } finally {
    remove();
  }
});

test("the CLI checks the committed pin against a checkout's origin/main", () => {
  const { repo, remove } = pinRepo();
  try {
    assert.throws(
      () =>
        execFileSync(process.execPath, [cli, "--check-on-main", repo], {
          env: { PATH: process.env.PATH },
          stdio: ["ignore", "pipe", "pipe"],
        }),
      (error) => error.status === 1 && /could not be fetched/.test(String(error.stderr)),
    );
  } finally {
    remove();
  }
});
