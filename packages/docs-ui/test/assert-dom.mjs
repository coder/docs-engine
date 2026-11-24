import assert from "node:assert";
import strict from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import { isDeepStrictEqual } from "node:util";

export const GUARDED = Symbol.for("@coder/docs-ui/assert-dom-guard");

const isNode = (value) =>
  typeof value === "object" &&
  value !== null &&
  typeof value.nodeType === "number" &&
  typeof value.nodeName === "string";

const hasNode = (value) => isNode(value) || (Array.isArray(value) && value.some(isNode));

function describe(value) {
  if (Array.isArray(value)) return value.map(describe);
  if (!isNode(value)) return value;
  let text;
  try {
    text = value.outerHTML ?? (value.nodeType === 3 ? `#text ${value.data}` : value.nodeName);
  } catch {
    text = value.nodeName;
  }
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

function guard(original, operator, passes) {
  const guarded = function (actual, expected, message) {
    if (!hasNode(actual) && !hasNode(expected)) return original.apply(this, arguments);
    if (passes(actual, expected)) return;
    if (message instanceof Error) throw message;
    const [shownActual, shownExpected] = [describe(actual), describe(expected)];
    const twins = !operator.startsWith("not") && isDeepStrictEqual(shownActual, shownExpected);
    throw new assert.AssertionError({
      actual: shownActual,
      expected: shownExpected,
      operator,
      message:
        message ?? (twins ? "The values are different nodes with the same markup" : undefined),
      stackStartFn: guarded,
    });
  };
  guarded[GUARDED] = true;
  return guarded;
}

// A failing assert diffs both printouts, and a rendered node prints its whole fiber tree (nodejs/node#61347).
// Drop this guard, its AGENTS.md rule and the lint restriction once every supported Node includes that fix.
export function guardDomAssertions() {
  if (assert.strictEqual[GUARDED]) return;
  const strictEqual = guard(assert.strictEqual, "strictEqual", Object.is);
  const notStrictEqual = guard(assert.notStrictEqual, "notStrictEqual", (a, b) => !Object.is(a, b));
  const deepStrictEqual = guard(assert.deepStrictEqual, "deepStrictEqual", isDeepStrictEqual);
  const notDeepStrictEqual = guard(
    assert.notDeepStrictEqual,
    "notDeepStrictEqual",
    (a, b) => !isDeepStrictEqual(a, b),
  );
  Object.assign(assert, { strictEqual, notStrictEqual, deepStrictEqual, notDeepStrictEqual });
  Object.assign(strict, { strictEqual, notStrictEqual, deepStrictEqual, notDeepStrictEqual });
  Object.assign(strict, {
    equal: strictEqual,
    notEqual: notStrictEqual,
    deepEqual: deepStrictEqual,
    notDeepEqual: notDeepStrictEqual,
  });
  syncBuiltinESMExports();
}
