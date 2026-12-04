import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflowsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.github/workflows",
);

const workflowLines = readdirSync(workflowsDir)
  .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
  .flatMap((file) =>
    readFileSync(path.join(workflowsDir, file), "utf8")
      .split("\n")
      .map((line, index) => ({ at: `${file}:${index + 1}`, line })),
  );

test("every workflow that creates a label creates it with --force", () => {
  const without = workflowLines
    .filter(({ line }) => line.includes("gh label create") && !line.includes("--force"))
    .map(({ at }) => at);
  assert.deepEqual(without, []);
});

test("no workflow checks for a label with a search before creating it", () => {
  const searching = workflowLines
    .filter(({ line }) => line.includes("gh label list") && line.includes("--search"))
    .map(({ at }) => at);
  assert.deepEqual(searching, []);
});
