import assert from "node:assert/strict";
import { test } from "node:test";
import {
  API_REFERENCE_DIR,
  HTTP_METHODS,
  assertInDocumentRefs,
  collectRefs,
  findExternalRef,
  isApiReferenceSlug,
  isHttpMethod,
} from "./openapi.js";
import { isObject } from "./json.js";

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

test("isObject accepts plain objects only", () => {
  assert.equal(isObject({}), true);
  assert.equal(isObject({ a: 1 }), true);
  for (const value of [null, undefined, [], "x", 1, true]) assert.equal(isObject(value), false);
});

test("collectRefs gathers every string $ref, however deep", () => {
  const refs = new Set<string>();
  collectRefs({ a: { $ref: "#/x" }, b: [{ c: { $ref: "#/y" } }, { $ref: 3 }], $ref: "#/z" }, refs);
  assert.deepEqual([...refs].toSorted(), ["#/x", "#/y", "#/z"]);
});

test("isHttpMethod recognises an operation key", () => {
  for (const method of HTTP_METHODS) assert.equal(isHttpMethod(method), true);
  for (const value of ["GET", "parameters", "summary", 1, undefined]) {
    assert.equal(isHttpMethod(value), false);
  }
});

test("isApiReferenceSlug matches the reference and every page under it", () => {
  assert.equal(API_REFERENCE_DIR, "reference/api");
  assert.equal(isApiReferenceSlug(["reference", "api"]), true);
  assert.equal(isApiReferenceSlug(["reference", "api", "users", "get-user"]), true);
  assert.equal(isApiReferenceSlug(["reference", "cli"]), false);
  assert.equal(isApiReferenceSlug(["reference"]), false);
  assert.equal(isApiReferenceSlug(["api", "reference"]), false);
});
