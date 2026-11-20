import assert from "node:assert/strict";
import { test } from "node:test";
import { codeServerDrift, codeServerNote } from "./code-server-drift.mjs";
import { CODE_SERVER_PIN_FILE } from "./code-server-pin.mjs";
import { parseLsRemote } from "./reconcile.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const pin = { repo: "coder/code-server", ref: A };
const codeServerMain = (sha) => parseLsRemote(`${sha}\trefs/heads/main\r\n`);

test("the code-server pin is up to date while its docs tree matches code-server main", () => {
  assert.equal(codeServerDrift({ pin, refs: codeServerMain(A) }).behind, false);
  // main moved on commits that left docs/ alone.
  const drift = codeServerDrift({
    pin,
    refs: codeServerMain(B),
    contentIds: { [A]: "hash-1", [B]: "hash-1" },
  });
  assert.deepEqual(drift, {
    repo: "coder/code-server",
    pin: A,
    main: B,
    behind: false,
    compared: true,
  });
  assert.equal(codeServerNote(drift), "");
});

test("the code-server pin is behind once main's docs tree differs", () => {
  const drift = codeServerDrift({
    pin,
    refs: codeServerMain(B),
    contentIds: { [A]: "hash-1", [B]: "hash-2" },
  });
  assert.equal(drift.behind, true);
  assert.equal(drift.compared, true);
  const note = codeServerNote(drift);
  for (const part of [A, B, CODE_SERVER_PIN_FILE, "differ"]) assert.ok(note.includes(part), part);
  assert.ok(!note.includes("\n"), "the note is one GITHUB_OUTPUT line");
});

test("a pin that could not be fetched counts as behind, and the note does not claim the docs differ", () => {
  for (const contentIds of [undefined, { [B]: "hash-2" }]) {
    const drift = codeServerDrift({ pin, refs: codeServerMain(B), contentIds });
    assert.equal(drift.behind, true);
    assert.equal(drift.compared, false);
    const note = codeServerNote(drift);
    for (const part of [A, B, CODE_SERVER_PIN_FILE, "could not be compared"]) {
      assert.ok(note.includes(part), `${part} in ${note}`);
    }
    assert.ok(!note.includes("differ"), note);
    assert.ok(!note.includes("\n"), "the note is one GITHUB_OUTPUT line");
  }
});

test("a code-server repository with no main branch fails the comparison instead of passing it", () => {
  assert.throws(() => codeServerDrift({ pin, refs: { heads: {}, tags: {} } }), /no main branch/);
});
