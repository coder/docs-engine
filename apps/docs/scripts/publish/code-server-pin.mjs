#!/usr/bin/env node
// The code-server commit the latest version's publish syncs, checked in so a bump is a reviewed PR.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

/** The pin, relative to the repository root. */
export const CODE_SERVER_PIN_FILE = "apps/docs/code-server-docs.json";

const PIN_URL = new URL("../../code-server-docs.json", import.meta.url);
const OWNER_NAME = /^[A-Za-z0-9-]+\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The pin's `{ repo, ref }`: a GitHub `owner/name` and a full commit sha.
 * Anything else, including an extra key, is refused.
 * @param {string} text
 */
export function parseCodeServerPin(text) {
  let pin;
  try {
    pin = JSON.parse(text);
  } catch (error) {
    throw new Error(`${CODE_SERVER_PIN_FILE} is not JSON: ${error.message}`);
  }
  if (pin === null || typeof pin !== "object" || Array.isArray(pin)) {
    throw new Error(`${CODE_SERVER_PIN_FILE} must be an object with repo and ref`);
  }
  const keys = Object.keys(pin).toSorted();
  if (keys.join(",") !== "ref,repo") {
    throw new Error(
      `${CODE_SERVER_PIN_FILE} must hold exactly repo and ref, not ${JSON.stringify(keys)}`,
    );
  }
  if (typeof pin.repo !== "string" || !OWNER_NAME.test(pin.repo)) {
    throw new Error(
      `${CODE_SERVER_PIN_FILE} repo must be a GitHub owner/name: ${JSON.stringify(pin.repo)}`,
    );
  }
  if (typeof pin.ref !== "string" || !COMMIT.test(pin.ref)) {
    throw new Error(
      `${CODE_SERVER_PIN_FILE} ref must be a full lowercase commit sha: ${JSON.stringify(pin.ref)}`,
    );
  }
  return { repo: pin.repo, ref: pin.ref };
}

/** The committed pin. */
export function readCodeServerPin() {
  return parseCodeServerPin(readFileSync(PIN_URL, "utf8"));
}

/** The pin as GITHUB_OUTPUT lines, for a checkout and the sync's DOCS_CODE_SERVER_* variables. */
export function codeServerPinOutputs(pin) {
  return [
    `repository=${pin.repo}`,
    `ref=${pin.ref}`,
    `repo_url=https://github.com/${pin.repo}`,
    "",
  ].join("\n");
}

/**
 * Throws unless `ref` is in the git checkout at `cwd` and reachable from `main`,
 * so a pin can never name a commit that only a fork or a pull request holds.
 * @param {{ cwd: string, ref: string, main?: string }} options
 */
export function checkPinOnMain({ cwd, ref, main = "origin/main" }) {
  const git = (...args) => execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
  try {
    git("cat-file", "-e", `${ref}^{commit}`);
  } catch {
    throw new Error(`the pinned commit ${ref} could not be fetched`);
  }
  try {
    git("rev-parse", "--verify", "--quiet", `${main}^{commit}`);
  } catch {
    throw new Error(`there is no ${main} to check the pinned commit ${ref} against`);
  }
  try {
    git("merge-base", "--is-ancestor", ref, main);
  } catch (error) {
    if (error.status === 1) throw new Error(`the pinned commit ${ref} is not reachable from main`);
    throw error;
  }
}

if (process.argv[1]?.endsWith("code-server-pin.mjs")) {
  const pin = readCodeServerPin();
  const checkout = process.argv[2] === "--check-on-main" ? process.argv[3] : undefined;
  if (checkout) {
    try {
      checkPinOnMain({ cwd: checkout, ref: pin.ref });
    } catch (error) {
      console.error(`${CODE_SERVER_PIN_FILE}: ${error.message}`);
      process.exit(1);
    }
    console.log(`${pin.repo}@${pin.ref} is on main`);
  } else {
    const outputs = codeServerPinOutputs(pin);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs);
    else process.stdout.write(outputs);
  }
}
