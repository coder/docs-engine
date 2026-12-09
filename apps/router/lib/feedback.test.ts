import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CANONICAL_LAYOUT, FEEDBACK_KEY, lineKey, parseManifestItems } from "@coder/docs-manifest";
import { type Getter, setArchiveGetForTests } from "./archive.js";
import { createFeedbackHandlerFromEnv, parseAllowedOrigins, parsePageOrigin } from "./feedback.js";
import { setManifestReaderForTests } from "./manifest.js";

test("allowed origins default to coder.com and drop anything that is not a bare origin", () => {
  assert.deepEqual(parseAllowedOrigins(undefined), ["https://coder.com"]);
  assert.deepEqual(parseAllowedOrigins(" , nope, https://x.example/path"), ["https://coder.com"]);
  assert.deepEqual(parseAllowedOrigins("https://a.example/, https://b.example:8443"), [
    "https://a.example",
    "https://b.example:8443",
  ]);
});

test("missing Linear configuration answers 503 and does not throw at creation", async () => {
  const handler = createFeedbackHandlerFromEnv({});
  const response = await handler(
    new Request("https://coder.com/docs/api/feedback", { method: "POST" }),
  );
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("origins are normalised to their canonical form", () => {
  assert.deepEqual(parseAllowedOrigins("https://Coder.com, https://coder.com/"), [
    "https://coder.com",
  ]);
  assert.equal(parsePageOrigin(undefined), "https://coder.com");
  assert.equal(parsePageOrigin("https://Docs.Example/"), "https://docs.example");
  assert.equal(parsePageOrigin("https://docs.example/path"), "https://coder.com");
});

const SHA = "0123456789abcdef0123456789abcdef01234567";
const PAGE_KEY = `versions/2.37/${SHA}/docs/admin/users/index.html`;
const originalFetch = globalThis.fetch;

afterEach(() => {
  setArchiveGetForTests(undefined);
  setManifestReaderForTests(undefined);
  globalThis.fetch = originalFetch;
});

type Stored = "page" | "miss" | "fail" | { index: string[] };

function wired(store: (key: string) => Stored) {
  const reads: string[] = [];
  const manifest = parseManifestItems({
    [lineKey("2.37")]: {
      id: "2.37",
      label: "v2.37",
      ref: "release/2.37",
      sha: SHA,
      publishedAt: "2026-10-26T10:00:00Z",
      layout: CANONICAL_LAYOUT,
      deployment: `https://abc123.private.blob.vercel-storage.com/versions/2.37/${SHA}`,
    },
    mainline: "2.37",
    [FEEDBACK_KEY]: { enabled: true, muted: [] },
  });
  setManifestReaderForTests({ read: async () => ({ manifest, fetchedAt: Date.now() }) });
  const get: Getter = async (key) => {
    reads.push(key);
    const outcome = store(key);
    if (outcome === "fail") throw new Error("Failed to fetch blob: 403");
    if (outcome === "miss") return null;
    const url = `https://abc123.private.blob.vercel-storage.com/${key}`;
    return {
      statusCode: 200,
      stream: new Blob([
        typeof outcome === "object"
          ? JSON.stringify({
              version: 1,
              files: Object.fromEntries(outcome.index.map((k) => [k, {}])),
            })
          : "x",
      ]).stream(),
      headers: new Headers(),
      blob: {
        url,
        downloadUrl: url,
        pathname: key,
        contentType: typeof outcome === "object" ? "application/json" : "text/html; charset=utf-8",
        contentDisposition: "inline",
        cacheControl: "",
        uploadedAt: new Date(0),
        etag: '"e"',
        size: 1,
      },
    };
  };
  setArchiveGetForTests(get);
  const linear: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    linear.push(url);
    if (url.endsWith("/oauth/token")) return Response.json({ access_token: "tok" });
    const query = JSON.parse(String(init?.body)).query as string;
    if (query.includes("commentCreate")) {
      return Response.json({ data: { commentCreate: { success: true, comment: { id: "c1" } } } });
    }
    return Response.json({ data: { issues: { nodes: [{ id: "i1" }] } } });
  };
  const handler = createFeedbackHandlerFromEnv({
    LINEAR_CLIENT_ID: "id",
    LINEAR_CLIENT_SECRET: "secret",
    LINEAR_TEAM_ID: "team",
    ROUTER_BASE_PATH: "/docs",
  });
  const submit = (path: string) =>
    handler(
      new Request("https://coder.com/docs/api/feedback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://coder.com",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify({
          kind: "page",
          opinion: "okay",
          message: "The helm values table is missing a setting.",
          page: { version: "2.37", path },
          submission: "k3j9x2m1",
          follows: null,
          hp: "",
          elapsedMs: 4200,
          widget: 1,
        }),
      }),
    );
  return { submit, linear, reads };
}

test("the real wiring refuses an unknown page without calling the sink", async () => {
  const { submit, linear } = wired(() => "miss");
  const response = await submit("/made/up/");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(linear.length, 0);
});

test("the real wiring sends a known page to the sink", async () => {
  const { submit, linear } = wired((key) => (key === PAGE_KEY ? "page" : "miss"));
  const response = await submit("/admin/users/");
  assert.equal(response.status, 202);
  assert.equal(linear.length > 0, true);
});

test("the real wiring answers 503 when the store fails, without calling the sink", async () => {
  const { submit, linear } = wired(() => "fail");
  const response = await submit("/admin/users/");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.notEqual(response.headers.get("retry-after"), null);
  assert.equal(linear.length, 0);
});

test("the real wiring checks the version's object index before reading an unlisted key", async () => {
  const { submit, linear, reads } = wired((key) =>
    key.endsWith("/_objects.json") ? { index: ["docs/admin/users/index.html"] } : "page",
  );
  const response = await submit("/made/up/");
  assert.equal(response.status, 404);
  assert.equal(linear.length, 0);
  assert.equal(
    reads.some((key) => key.endsWith("/made/up/index.html")),
    false,
  );
});
