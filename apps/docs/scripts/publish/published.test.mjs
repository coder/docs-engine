import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTagPublished } from "./published.mjs";

const document = {
  schemaVersion: 1,
  mainline: "2.37",
  lines: [],
  tags: [{ id: "2.37.3", line: "2.37", ref: "v2.37.3", publishedAt: "2026-09-20T09:00:00Z" }],
};
const serve =
  (body, status = 200) =>
  async (url) => {
    serve.lastUrl = url;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };

test("a tag listed in /versions.json is reported as already published", async () => {
  const fetch = serve(document);
  const result = await checkTagPublished({
    ref: "v2.37.3",
    siteUrl: "https://coder.com/beta-docs/",
    fetch,
  });
  assert.deepEqual(result, { skipped: true, id: "2.37.3" });
  assert.equal(serve.lastUrl, "https://coder.com/beta-docs/versions.json");
});

test("a tag missing from /versions.json is not skipped", async () => {
  const result = await checkTagPublished({
    ref: "v2.37.4",
    siteUrl: "https://coder.com/beta-docs",
    fetch: serve(document),
  });
  assert.deepEqual(result, { skipped: false, id: "2.37.4" });
});

test("main and release lines are never skipped and never fetch", async () => {
  const fetch = async () => assert.fail("must not fetch");
  for (const ref of ["main", "release/2.37"]) {
    assert.deepEqual(await checkTagPublished({ ref, siteUrl: "https://x", fetch }), {
      skipped: false,
    });
  }
});

test("force never skips and never fetches", async () => {
  const fetch = async () => assert.fail("must not fetch");
  assert.deepEqual(
    await checkTagPublished({ ref: "v2.37.3", force: true, siteUrl: "https://x", fetch }),
    { skipped: false, id: "2.37.3" },
  );
});

test("an unreadable document falls through to the build instead of skipping", async () => {
  const cases = [
    serve(document, 503),
    serve("not json"),
    serve({ schemaVersion: 1 }),
    async () => {
      throw new Error("network down");
    },
  ];
  for (const fetch of cases) {
    const result = await checkTagPublished({
      ref: "v2.37.3",
      siteUrl: "https://coder.com/beta-docs",
      fetch,
    });
    assert.equal(result.skipped, false);
    assert.match(result.warning, /./);
  }
});
