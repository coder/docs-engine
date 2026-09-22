import assert from "node:assert/strict";
import { test } from "node:test";
import { lineKey, parseManifestItems } from "@coder/docs-manifest";
import { forwardedRequestHeaders, planRewrite } from "./rewrite.js";

const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";
const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: "0123456789abcdef0123456789abcdef01234567",
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  mainline: "2.37",
});

test("plans a rewrite to the version deployment, keeping the query string", () => {
  const plan = planRewrite(new URL("https://docs.example/admin/users/?q=1"), manifest, {
    bypassSecret: "s3cret",
  });
  assert.equal(plan?.destination.href, `${DEPLOYMENT}/admin/users/?q=1`);
  assert.equal(plan?.headers.get("x-vercel-protection-bypass"), "s3cret");
});

test("omits the bypass header when no secret is configured", () => {
  const plan = planRewrite(new URL("https://docs.example/admin/"), manifest, {});
  assert.equal(plan?.headers.has("x-vercel-protection-bypass"), false);
});

test("reuses an already-resolved target instead of resolving the route again", () => {
  // Deliberately a different destination than resolving "/admin/" against
  // `manifest` would produce, so this only passes if the passed-in `target`
  // is what gets used.
  const target = { deployment: "https://custom.example", path: "/x/", versionId: "custom" };
  const plan = planRewrite(new URL("https://docs.example/admin/"), manifest, { target });
  assert.equal(plan?.destination.href, "https://custom.example/x/");
});

test("an explicit null target (route already resolved as unmatched) skips resolution and returns null", () => {
  const plan = planRewrite(new URL("https://docs.example/admin/"), manifest, { target: null });
  assert.equal(plan, null);
});

test("returns null for unknown versions so the router falls through to its 404", () => {
  assert.equal(planRewrite(new URL("https://docs.example/@9.9/admin/"), manifest, {}), null);
});

test("never rewrites to an origin other than the manifest's deployment (open-proxy / bypass-secret exfiltration guard)", () => {
  const payloads = [
    "https://docs.example//evil.example/x",
    "https://docs.example///evil.example/x",
    "https://docs.example/\\evil.example/x",
    "https://docs.example//evil.example:8080/x",
    "https://docs.example/@2.37//evil.example/x",
    "https://docs.example//evil.example/x?a=1",
  ];
  for (const href of payloads) {
    const plan = planRewrite(new URL(href), manifest, { bypassSecret: "s3cret" });
    assert.equal(plan, null, `expected no rewrite for ${href}`);
  }
});

test("forwards only safe request headers", () => {
  const incoming = new Headers({
    accept: "text/html",
    "accept-language": "en",
    cookie: "session=abc",
    authorization: "Bearer x",
    "x-forwarded-for": "1.2.3.4",
    "if-none-match": '"etag"',
    "user-agent": "test",
  });
  const forwarded = forwardedRequestHeaders(incoming);
  assert.equal(forwarded.get("accept"), "text/html");
  assert.equal(forwarded.get("accept-language"), "en");
  assert.equal(forwarded.get("if-none-match"), '"etag"');
  assert.equal(forwarded.get("user-agent"), "test");
  assert.equal(forwarded.has("cookie"), false);
  assert.equal(forwarded.has("authorization"), false);
  assert.equal(forwarded.has("x-forwarded-for"), false);
});
