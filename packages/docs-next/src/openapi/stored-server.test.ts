import assert from "node:assert/strict";
import test from "node:test";
import { repairStoredServer } from "./stored-server.js";

const KEY = "coder-api-server-url";
const stored = (deployment: unknown, url = "{deployment}") =>
  JSON.stringify({ url, variables: { deployment } });

test.afterEach(() => localStorage.clear());

test("a valid stored server is left as it is", () => {
  localStorage.setItem(KEY, stored("https://coder.example.com"));
  repairStoredServer(KEY);
  assert.equal(localStorage.getItem(KEY), stored("https://coder.example.com"));
});

test("surrounding white space is trimmed off a value that is otherwise valid", () => {
  localStorage.setItem(KEY, stored("  https://coder.example.com\n"));
  repairStoredServer(KEY);
  assert.equal(localStorage.getItem(KEY), stored("https://coder.example.com"));
});

for (const [label, value] of [
  ["a trailing dot after the port", " http://localhost:3142."],
  ["a relative URL", "not a url"],
  ["a non-HTTP scheme", "javascript:alert(1)"],
  ["empty", ""],
  ["not a string", 42],
] as const) {
  test(`a stored server that is ${label} is dropped, so the page falls back to the default`, () => {
    localStorage.setItem(KEY, stored(value));
    repairStoredServer(KEY);
    assert.equal(localStorage.getItem(KEY), null);
  });
}

test("a stored value that is not the shape fumadocs-openapi writes is dropped", () => {
  for (const value of ["{", "[]", JSON.stringify({ url: 1 }), JSON.stringify({ url: "x" })]) {
    localStorage.setItem(KEY, value);
    repairStoredServer(KEY);
    assert.equal(localStorage.getItem(KEY), null, value);
  }
});

test("nothing stored stays nothing", () => {
  repairStoredServer(KEY);
  assert.equal(localStorage.getItem(KEY), null);
});
