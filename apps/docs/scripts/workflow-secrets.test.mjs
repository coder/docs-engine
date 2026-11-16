import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobsReadingSecretsWithoutEnvironment } from "./workflow-secrets.mjs";

const workflowsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.github/workflows",
);

// The shape of the workflow a compromised account pushed to read DIST_APP_PRIVATE_KEY.
const exfiltrating = `name: backport-notes-sync
on:
  push:
    branches: [chore/backport-notes-sync]
permissions: {}
jobs:
  notes-sync:
    runs-on: ubuntu-latest
    steps:
      - name: assemble notes payload
        env:
          DIST_APP_PRIVATE_KEY: \${{ secrets.DIST_APP_PRIVATE_KEY }}
        run: echo "$DIST_APP_PRIVATE_KEY" | base64
`;

test("a job that reads a secret with no environment is flagged", () => {
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(exfiltrating), [
    { job: "notes-sync", secrets: ["DIST_APP_PRIVATE_KEY"] },
  ]);
});

test("a job that declares an environment, or reads only the job token, is not flagged", () => {
  const scoped = exfiltrating.replace(
    "    runs-on: ubuntu-latest\n",
    "    runs-on: ubuntu-latest\n    environment: docs-dist\n",
  );
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(scoped), []);
  const jobToken = exfiltrating.replace("secrets.DIST_APP_PRIVATE_KEY", "secrets.GITHUB_TOKEN");
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(jobToken), []);
});

test("a guard step that refuses to run holding a secret is not a read, but any other step in its job is", () => {
  const guard = `jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Refuse to run holding a Vercel secret
        env:
          VERCEL_TOKEN: \${{ secrets.VERCEL_TOKEN }}
        run: test -z "$VERCEL_TOKEN"
      - name: Build
        run: pnpm build
`;
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(guard), []);
  const reads = guard.replace(
    "        run: pnpm build\n",
    "        env:\n          VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}\n        run: pnpm build\n",
  );
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(reads), [
    { job: "build", secrets: ["VERCEL_TOKEN"] },
  ]);
});

test("the cross-repository read token falls back to the job token and is the one named exception", () => {
  const checkout = `jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          token: \${{ secrets.DOCS_ENGINE_READ_TOKEN || github.token }}
`;
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(checkout), []);
  const bare = checkout.replace(" || github.token", "");
  assert.deepEqual(jobsReadingSecretsWithoutEnvironment(bare), [
    { job: "check", secrets: ["DOCS_ENGINE_READ_TOKEN"] },
  ]);
});

test("no workflow in this repository reads a secret from a job without an environment", () => {
  const files = readdirSync(workflowsDir).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(files.length > 5, "the scan found the workflows");
  for (const file of files) {
    const text = readFileSync(path.join(workflowsDir, file), "utf8");
    assert.deepEqual(jobsReadingSecretsWithoutEnvironment(text), [], file);
  }
});
