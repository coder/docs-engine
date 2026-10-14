import assert from "node:assert/strict";
import { test } from "node:test";
import { FALLBACK_CSP, notFoundResponse, placeholderResponse, redirectResponse } from "./pages.js";

test("the plain fallback pages carry a policy that allows only inline styles", async () => {
  assert.equal(
    FALLBACK_CSP,
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
  );
  for (const response of [notFoundResponse(), placeholderResponse()]) {
    assert.equal(response.headers.get("content-security-policy"), FALLBACK_CSP);
    const body = await response.text();
    assert.doesNotMatch(body, /<(script|img|link|iframe|object|embed)\b/i);
  }
});

test("a redirect only ever points at a path on this site", () => {
  assert.equal(
    redirectResponse("/beta-docs/v2.38/x").headers.get("location"),
    "/beta-docs/v2.38/x",
  );
  for (const location of [
    "//evil.example/x",
    "/\\evil.example/x",
    "/a/\\evil.example",
    "/\t/evil.example/x",
    "https://evil.example/x",
    "evil.example",
    "",
  ]) {
    assert.throws(() => redirectResponse(location), /path on this site/, location);
  }
});

test("only the path of a redirect target is checked, so its query may hold \\ or //", () => {
  for (const location of ["/a?x=\\y", "/a?next=//evil.example", "/a/?x=\\\\evil.example"]) {
    assert.equal(redirectResponse(location).headers.get("location"), location, location);
  }
  for (const location of ["/a\\b?x=1", "//evil.example?x=1", "/\\evil.example?x=\\y"]) {
    assert.throws(() => redirectResponse(location), /path on this site/, location);
  }
});
