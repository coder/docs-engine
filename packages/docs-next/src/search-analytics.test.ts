import assert from "node:assert/strict";
import test from "node:test";
import { searchGoalTerm } from "./search-analytics.js";

test("an ordinary term is trimmed and kept", () => {
  assert.equal(searchGoalTerm("  workspace proxy  "), "workspace proxy");
});

test("an empty or whitespace-only term is dropped", () => {
  assert.equal(searchGoalTerm(""), null);
  assert.equal(searchGoalTerm("   "), null);
});

test("a token-shaped run of 20 or more characters is dropped", () => {
  assert.equal(searchGoalTerm("coder_session_AbCdEf0123456789xyz"), null);
  assert.equal(searchGoalTerm("a".repeat(20)), null);
  assert.equal(searchGoalTerm("token a1b2c3d4e5f6g7h8i9j0"), null);
  assert.equal(searchGoalTerm("workspace-proxy-configuration"), null);
  assert.equal(searchGoalTerm("a".repeat(19)), "a".repeat(19));
});

test("an email address is dropped", () => {
  assert.equal(searchGoalTerm("jo@example.com"), null);
  assert.equal(searchGoalTerm("reset password for jo@example.com"), null);
});

test("a term over 100 characters is dropped and never truncated", () => {
  const spaced = "a b ".repeat(26).trim();
  assert.equal(spaced.length, 103);
  assert.equal(searchGoalTerm(spaced), null);
  assert.equal(searchGoalTerm(spaced.slice(0, 100).trim())?.length, 99);
  const exact = `${"ab ".repeat(33)}a`;
  assert.equal(exact.length, 100);
  assert.equal(searchGoalTerm(exact), exact);
  assert.equal(searchGoalTerm(`${exact}b`), null);
});
