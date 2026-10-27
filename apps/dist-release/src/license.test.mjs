import assert from "node:assert/strict";
import test from "node:test";
import { DRY_RUN_LICENSE, licenseFor } from "./license.mjs";

test("a dry run stamps UNLICENSED and a LICENSE that says it is not a release", () => {
  for (const configured of [
    { spdx: null, text: null },
    { spdx: "Apache-2.0", text: "Apache License\n" },
  ]) {
    assert.equal(licenseFor({ release: false, configured }), DRY_RUN_LICENSE);
  }
  assert.equal(DRY_RUN_LICENSE.spdx, null);
  assert.match(DRY_RUN_LICENSE.text, /not a release/i);
});

test("a release refuses to run without both the license id and its text", () => {
  for (const configured of [
    { spdx: null, text: null },
    { spdx: "Apache-2.0", text: null },
    { spdx: "Apache-2.0", text: "" },
    { spdx: "Apache-2.0", text: " \n" },
    { spdx: null, text: "Apache License\n" },
  ]) {
    assert.throws(
      () => licenseFor({ release: true, configured }),
      /LICENSE\.spdx and LICENSE\.text/,
      JSON.stringify(configured),
    );
  }
});

test("a release uses the configured license", () => {
  const configured = { spdx: "Apache-2.0", text: "Apache License\n" };
  assert.equal(licenseFor({ release: true, configured }), configured);
});
