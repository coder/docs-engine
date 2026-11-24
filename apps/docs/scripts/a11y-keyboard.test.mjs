import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BROWSERS,
  DEFAULT_API_PAGE,
  DEFAULT_PAGE,
  composite,
  contrastRatio,
  parseArgs,
  runName,
  runsFor,
} from "./a11y-keyboard-helpers.mjs";

test("parseArgs defaults to both browsers and reads the flags", () => {
  assert.deepEqual(parseArgs([]), {
    out: undefined,
    page: DEFAULT_PAGE,
    apiPage: DEFAULT_API_PAGE,
    browsers: BROWSERS,
  });
  assert.deepEqual(
    parseArgs([
      "--out",
      "o",
      "--page",
      "/install",
      "--api-page",
      "/api/x",
      "--browsers",
      "firefox",
    ]),
    { out: "o", page: "/install", apiPage: "/api/x", browsers: ["firefox"] },
  );
  assert.throws(() => parseArgs(["--browsers", "webkit"]), /Unknown browser webkit/);
  assert.throws(() => parseArgs(["--bogus"]), /Unknown flag/);
  assert.throws(() => parseArgs(["--page"]), /needs a value/);
});

test("runsFor covers every viewport and scheme in each browser", () => {
  const names = runsFor(["chromium", "firefox"]).map(runName);
  assert.equal(names.length, 8);
  assert.ok(names.includes("chromium mobile dark"));
  assert.ok(names.includes("firefox desktop light"));
});

test("contrastRatio matches the WCAG reference values", () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]), 21);
  assert.equal(contrastRatio([255, 255, 255], [0, 0, 0]), 21);
  assert.equal(contrastRatio([119, 119, 119], [119, 119, 119]), 1);
  // #767676 on white is the usual 4.5:1 boundary.
  assert.ok(Math.abs(contrastRatio([118, 118, 118], [255, 255, 255]) - 4.54) < 0.01);
});

test("composite paints a translucent colour over an opaque one", () => {
  assert.deepEqual(composite([0, 0, 0, 0.5], [255, 255, 255]), [127.5, 127.5, 127.5]);
  assert.deepEqual(composite([10, 20, 30, 1], [255, 255, 255]), [10, 20, 30]);
  assert.deepEqual(composite([10, 20, 30, 0], [1, 2, 3]), [1, 2, 3]);
});
