import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  fileURLToPath(new URL("../../../../.github/workflows/republish-lines.yml", import.meta.url)),
  "utf8",
);

// GitHub refuses a matrix of more than 256 entries.
const MATRIX_LIMIT = 256;

// The enumerate step's lines from the batch comment to the second batch output.
function splitScript() {
  const lines = workflow.split("\n");
  const start = lines.findIndex((l) => l.includes("GitHub caps a matrix"));
  const end = lines.findIndex((l) => l.includes('echo "batch_2='));
  assert.ok(start !== -1 && end > start, "the enumerate step splits refs into batches");
  return lines
    .slice(start, end + 1)
    .map((l) => l.trim())
    .join("\n");
}

function runSplit(count) {
  const dir = mkdtempSync(join(tmpdir(), "republish-"));
  const output = join(dir, "output");
  const refs = JSON.stringify(Array.from({ length: count }, (_, i) => `v2.${i}.0`));
  try {
    execFileSync("bash", ["-euo", "pipefail", "-c", splitScript()], {
      env: { ...process.env, refs, GITHUB_OUTPUT: output },
      stdio: ["ignore", "ignore", "pipe"],
    });
  } catch (error) {
    return { error: String(error.stderr) };
  }
  const out = Object.fromEntries(
    readFileSync(output, "utf8")
      .trim()
      .split("\n")
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), JSON.parse(line.slice(at + 1))];
      }),
  );
  return { refs: JSON.parse(refs), ...out };
}

for (const count of [0, 1, 250, 251, 299, 500]) {
  test(`${count} refs split into two batches that each fit a matrix and add up to the whole`, () => {
    const { refs, batch_1, batch_2, error } = runSplit(count);
    assert.equal(error, undefined);
    assert.ok(batch_1.length <= MATRIX_LIMIT && batch_2.length <= MATRIX_LIMIT);
    assert.deepEqual([...batch_1, ...batch_2], refs);
  });
}

test("more refs than two batches hold fails the run instead of dropping any", () => {
  const { error } = runSplit(501);
  assert.match(error, /501 refs need more than the two publish batches/);
});

test("each publish job takes its own batch, and the second waits for the first", () => {
  const job = (name) => {
    const lines = workflow.split("\n");
    const start = lines.indexOf(`  ${name}:`);
    assert.notEqual(start, -1, `no job ${name}`);
    const end = lines.findIndex((l, i) => i > start && /^ {2}[^\s#]/.test(l));
    return lines.slice(start, end === -1 ? undefined : end).join("\n");
  };
  assert.match(job("publish"), /ref: \$\{\{ fromJSON\(needs\.enumerate\.outputs\.batch_1\) \}\}/);
  const rest = job("publish-rest");
  assert.match(rest, /ref: \$\{\{ fromJSON\(needs\.enumerate\.outputs\.batch_2\) \}\}/);
  assert.match(rest, /needs: \[site, enumerate, publish\]/);
  assert.match(rest, /!cancelled\(\)/);
  assert.doesNotMatch(workflow, /fromJSON\(needs\.enumerate\.outputs\.refs\)/);
});
