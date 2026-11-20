import assert from "node:assert/strict";
import { test } from "node:test";
import { MATRIX_LIMIT, groupRefsByLine } from "./republish-groups.mjs";

test("each release line is one group holding the line first, then its tags in version order", () => {
  assert.deepEqual(
    groupRefsByLine(["release/2.38", "v2.38.10", "v2.38.9", "release/2.39", "v2.39.0", "main"]),
    [
      { line: "main", refs: ["main"] },
      { line: "2.39", refs: ["release/2.39", "v2.39.0"] },
      { line: "2.38", refs: ["release/2.38", "v2.38.9", "v2.38.10"] },
    ],
  );
});

test("lines run newest first, compared as numbers", () => {
  const lines = groupRefsByLine(["release/2.9", "release/2.10", "release/2.39"]).map((g) => g.line);
  assert.deepEqual(lines, ["2.39", "2.10", "2.9"]);
});

test("a tag whose line is not listed still gets its own group", () => {
  assert.deepEqual(groupRefsByLine(["v2.8.4", "v2.8.1"]), [
    { line: "2.8", refs: ["v2.8.1", "v2.8.4"] },
  ]);
});

test("every ref lands in exactly one group", () => {
  const refs = ["main"];
  for (let minor = 9; minor <= 39; minor++) {
    refs.push(`release/2.${minor}`);
    for (let patch = 0; patch < 9; patch++) refs.push(`v2.${minor}.${patch}`);
  }
  const groups = groupRefsByLine(refs);
  assert.deepEqual(groups.flatMap((g) => g.refs).sort(), [...refs].sort());
  assert.ok(refs.length > MATRIX_LIMIT, "the fixture is bigger than one matrix");
});

test("a ref of any other shape fails instead of being dropped", () => {
  for (const bad of ["release/2", "v2.39", "2.39.1", "feature/x", "release/2.39/x", ""]) {
    assert.throws(() => groupRefsByLine(["release/2.39", bad]), /cannot group ref/, bad);
  }
});

test("a duplicated ref fails", () => {
  assert.throws(() => groupRefsByLine(["v2.39.0", "v2.39.0"]), /listed twice/);
});

test("a line with more refs than a matrix holds fails", () => {
  const refs = Array.from({ length: MATRIX_LIMIT + 1 }, (_, i) => `v2.39.${i}`);
  assert.throws(() => groupRefsByLine(refs), /2\.39 has 257 refs/);
});
