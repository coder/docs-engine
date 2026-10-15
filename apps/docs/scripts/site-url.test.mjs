import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalSiteUrlForEnv, siteUrlForEnv } from "./site-url.mjs";

const SITE_URL = "https://coder.com/beta-docs";

test("siteUrlForEnv names the public site on a production build", () => {
  assert.equal(
    siteUrlForEnv({
      VERCEL_ENV: "production",
      VERCEL_URL: "docs-abc.vercel.app",
      DOCS_SITE_URL: SITE_URL,
    }),
    SITE_URL,
  );
});

test("siteUrlForEnv names the deployment itself on a preview", () => {
  assert.equal(
    siteUrlForEnv({
      VERCEL_ENV: "preview",
      VERCEL_URL: "docs-abc.vercel.app",
      DOCS_SITE_URL: SITE_URL,
    }),
    "https://docs-abc.vercel.app",
  );
});

test("siteUrlForEnv keeps a base path on a preview", () => {
  assert.equal(
    siteUrlForEnv(
      { VERCEL_ENV: "preview", VERCEL_URL: "docs-abc.vercel.app", DOCS_SITE_URL: SITE_URL },
      "/beta-docs",
    ),
    "https://docs-abc.vercel.app/beta-docs",
  );
});

// The publisher workflow, and a local build, set no VERCEL_ENV at all.
test("siteUrlForEnv falls back to the configured site url off Vercel", () => {
  assert.equal(siteUrlForEnv({ DOCS_SITE_URL: SITE_URL }), SITE_URL);
  assert.equal(siteUrlForEnv({ VERCEL_ENV: "preview", DOCS_SITE_URL: SITE_URL }), SITE_URL);
});

test("siteUrlForEnv yields nothing when no site url is configured", () => {
  assert.equal(siteUrlForEnv({}), undefined);
  assert.equal(siteUrlForEnv({ DOCS_SITE_URL: "" }), undefined);
});

test("canonicalSiteUrlForEnv names the public site even on a preview", () => {
  assert.equal(
    canonicalSiteUrlForEnv({
      VERCEL_ENV: "preview",
      VERCEL_URL: "docs-abc.vercel.app",
      DOCS_SITE_URL: SITE_URL,
    }),
    SITE_URL,
  );
  assert.equal(canonicalSiteUrlForEnv({ DOCS_SITE_URL: SITE_URL }), SITE_URL);
});

test("canonicalSiteUrlForEnv yields nothing when no site url is configured", () => {
  assert.equal(canonicalSiteUrlForEnv({}), undefined);
  assert.equal(canonicalSiteUrlForEnv({ DOCS_SITE_URL: "" }), undefined);
});
