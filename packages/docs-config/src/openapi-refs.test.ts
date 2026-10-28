import assert from "node:assert/strict";
import { test } from "node:test";
import { assertInDocumentRefs, findExternalRef } from "./openapi-refs.js";

test("in-document references pass", () => {
  assert.equal(
    findExternalRef({ a: { $ref: "#/definitions/x" }, b: [{ $ref: "#/c" }] }),
    undefined,
  );
});

test("a URL or file reference is found by its JSON pointer", () => {
  assert.equal(
    findExternalRef({
      paths: { "/a/b": { get: { schema: { $ref: "https://example.com/x.json" } } } },
    }),
    "/paths/~1a~1b/get/schema/$ref",
  );
  assert.equal(findExternalRef({ list: [{}, { $ref: "../x.json" }] }), "/list/1/$ref");
  assert.throws(
    () => assertInDocumentRefs({ $ref: "../x.json" }, "swagger.json"),
    /\$ref at \/\$ref/,
  );
});
