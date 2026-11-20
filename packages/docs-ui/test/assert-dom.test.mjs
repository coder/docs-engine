import legacy from "node:assert";
import assert, { equal } from "node:assert/strict";
import test from "node:test";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { GUARDED } from "./assert-dom.mjs";

// Keep the rendered tree tiny: if the guard were missing, each failure below would diff its fiber tree.
for (const [name, fn] of Object.entries({ equal, "legacy.strictEqual": legacy.strictEqual })) {
  if (!fn[GUARDED])
    throw new Error(`the test preload didn't install the DOM assertion guard on ${name}`);
}

async function mount(t) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(h("p", null, h("span", { "data-label": "a" }, "same"), h("span", null, "same")));
  });
  const [labelled, plain] = container.querySelectorAll("span");
  return { paragraph: container.querySelector("p"), labelled, plain };
}

function failure(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof assert.AssertionError, String(error));
    assert.ok(error.message.length < 500, `a ${error.message.length}-character message`);
    return error;
  }
  throw new Error("expected the assertion to fail");
}

test("a failing comparison with a rendered node reports its markup, through every assert entry point", async (t) => {
  const { labelled } = await mount(t);
  for (const strictEqual of [assert.equal, assert.strictEqual, equal, legacy.strictEqual]) {
    const error = failure(() => strictEqual(labelled, null));
    assert.equal(error.actual, '<span data-label="a">same</span>');
    assert.equal(error.expected, null);
  }
});

test("each guarded comparison fails when it should, with the nodes described", async (t) => {
  const { paragraph, labelled, plain } = await mount(t);
  const cases = [
    ["equal", () => assert.equal(paragraph, labelled), "strictEqual"],
    ["notEqual", () => assert.notEqual(labelled, labelled), "notStrictEqual"],
    ["deepEqual", () => assert.deepEqual([labelled], [plain]), "deepStrictEqual"],
    ["notDeepEqual", () => assert.notDeepEqual([plain], [plain]), "notDeepStrictEqual"],
  ];
  for (const [name, fn, operator] of cases) {
    const error = failure(fn);
    assert.equal(error.operator, operator, name);
    assert.ok(
      [error.actual].flat().every((value) => typeof value === "string"),
      name,
    );
  }
});

test("two distinct nodes with the same markup are still unequal", async (t) => {
  const { plain } = await mount(t);
  const twin = plain.cloneNode(true);
  const error = failure(() => assert.equal(plain, twin));
  assert.equal(error.actual, error.expected);
  assert.match(error.message, /^The values are different nodes with the same markup/);
});

test("passing comparisons with nodes still pass", async (t) => {
  const { paragraph, labelled, plain } = await mount(t);
  assert.equal(labelled, labelled);
  assert.notEqual(labelled, plain);
  assert.equal(document.activeElement, document.body);
  assert.deepEqual([...paragraph.children], [labelled, plain]);
  assert.notDeepEqual([labelled], [plain]);
});

test("a custom message or error still applies", async (t) => {
  const { labelled } = await mount(t);
  assert.match(
    failure(() => assert.equal(labelled, null, "no label expected")).message,
    /^no label expected/,
  );
  const custom = new TypeError("custom error");
  assert.throws(
    () => assert.equal(labelled, null, custom),
    (error) => error === custom,
  );
});

test("comparisons without nodes keep Node's own behaviour", () => {
  assert.throws(() => assert.equal(1, 2), { actual: 1, expected: 2, operator: "strictEqual" });
  assert.throws(() => assert.deepEqual({ a: [1] }, { a: [2] }), { operator: "deepStrictEqual" });
  assert.deepEqual({ a: [1] }, { a: [1] });
});
