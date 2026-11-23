import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const read = (file) =>
  readFileSync(
    fileURLToPath(new URL(`../../../../.github/workflows/${file}`, import.meta.url)),
    "utf8",
  );

function job(text, name) {
  const lines = text.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  assert.notEqual(start, -1, `no job ${name}`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[^\s#]/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

test("enumerate groups the refs by release line", () => {
  const enumerate = job(read("republish-lines.yml"), "enumerate");
  assert.match(enumerate, /node apps\/docs\/scripts\/publish\/republish-groups\.mjs/);
  assert.match(enumerate, /lines: \$\{\{ steps\.list\.outputs\.lines \}\}/);
});

test("publish runs one line at a time, each through republish-line.yml", () => {
  const publish = job(read("republish-lines.yml"), "publish");
  assert.match(publish, /max-parallel: 1$/m);
  assert.match(publish, /line: \$\{\{ fromJSON\(needs\.enumerate\.outputs\.lines\) \}\}/);
  assert.match(publish, /uses: \.\/\.github\/workflows\/republish-line\.yml/);
  assert.match(publish, /refs: \$\{\{ toJSON\(matrix\.line\.refs\) \}\}/);
  // A push or schedule has no `inputs`, and fromJSON of an empty one is an error.
  assert.match(
    publish,
    /max_parallel: \$\{\{ github\.event_name == 'workflow_dispatch' && fromJSON\(inputs\.max_parallel\) \|\| 2 \}\}/,
  );
  assert.doesNotMatch(
    read("republish-lines.yml"),
    /uses: \.\/\.github\/workflows\/publish-version\.yml/,
  );
});

test("a line's refs publish in a matrix capped at the run's max_parallel", () => {
  const line = job(read("republish-line.yml"), "publish");
  assert.match(line, /max-parallel: \$\{\{ inputs\.max_parallel \}\}/);
  assert.match(line, /ref: \$\{\{ fromJSON\(inputs\.refs\) \}\}/);
  assert.match(line, /uses: \.\/\.github\/workflows\/publish-version\.yml/);
  assert.match(line, /force: \$\{\{ inputs\.force \}\}/);
  assert.match(line, /site: \$\{\{ inputs\.site \}\}/);
});
