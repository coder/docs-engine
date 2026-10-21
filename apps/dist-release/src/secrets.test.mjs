import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { findSecrets } from "./secrets.mjs";
import { tempDir } from "./temp-dir.mjs";

const hasGitleaks = (() => {
  try {
    execFileSync("gitleaks", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const needsGitleaks = hasGitleaks ? {} : { skip: "gitleaks is not on PATH" };

// Built at run time so no secret-shaped string is committed.
const plantedKey = () => `AWS_ACCESS_KEY_ID=${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}\n`;

function packageWith(name, body) {
  const dir = tempDir("secrets-");
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(path.join(dir, "dist", name), body);
  return dir;
}

test("a missing gitleaks fails closed when it is required", async () => {
  const problems = await findSecrets(tempDir("secrets-"), {
    command: "gitleaks-is-not-installed",
    required: true,
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /gitleaks is required but was not found/);
});

test("a missing gitleaks is skipped when it is not required", async () => {
  const problems = await findSecrets(tempDir("secrets-"), {
    command: "gitleaks-is-not-installed",
    required: false,
  });
  assert.deepEqual(problems, []);
});

test("a clean package has no findings", needsGitleaks, async () => {
  assert.deepEqual(await findSecrets(packageWith("index.js", "export {};\n"), {}), []);
});

test("a planted secret is reported by rule and file without its value", needsGitleaks, async () => {
  const problems = await findSecrets(packageWith("config.env", plantedKey()), {});
  assert.equal(problems.length, 1);
  assert.match(problems[0], /aws-access-token/);
  assert.match(problems[0], /config\.env/);
  assert.doesNotMatch(problems[0], /ABCDEFGHIJKLMNOP/);
});

test("a gitleaks run that errors is a problem, not a pass", needsGitleaks, async () => {
  await assert.rejects(() => findSecrets(path.join(tempDir("secrets-"), "missing"), {}));
});
