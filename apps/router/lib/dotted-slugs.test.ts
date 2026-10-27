import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  type ManifestReader,
  lineKey,
  parseManifestItems,
} from "@coder/docs-manifest";
import realRules from "../redirects.json" with { type: "json" };
import { createArchiveHandler } from "./archive-handler.js";
import { dottedSlugPath } from "./dotted-slugs.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const prefix = (id: string) => `versions/${id}/${SHA}`;
const published = { sha: SHA, publishedAt: "2026-10-26T10:00:00Z", layout: CANONICAL_LAYOUT };
const entry = (id: string, extra: object) => ({
  ...published,
  id,
  deployment: `${STORE}/${prefix(id)}`,
  ...extra,
});
const manifest = parseManifestItems({
  [lineKey("2.37")]: entry("2.37", { label: "v2.37", ref: "release/2.37" }),
  [lineKey("2.36")]: entry("2.36", { label: "v2.36", ref: "release/2.36" }),
  [DEV_KEY]: entry("main", { ref: "main" }),
  mainline: "2.37",
});

// The release lines keep the ESR guides under install/releases; main moved them to install/operate/upgrade.
const pages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/index.html`]: "2.37 home",
  [`${prefix("2.37")}/beta-docs/install/releases/esr-2-24-2-29-upgrade/index.html`]: "2.37 esr",
  [`${prefix("2.37")}/beta-docs/install/releases/esr-2-24-2-29-upgrade.md`]: "2.37 esr md",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.36")}/beta-docs/v2.36/index.html`]: "2.36 home",
  [`${prefix("2.36")}/beta-docs/v2.36/install/releases/esr-2-29-2-34-upgrade/index.html`]:
    "2.36 esr",
  [`${prefix("2.36")}/beta-docs/_not-found/index.html`]: "2.36 not found",
  [`${prefix("main")}/beta-docs/@main/index.html`]: "main home",
  [`${prefix("main")}/beta-docs/@main/install/operate/upgrade/esr-2-24-2-29-upgrade/index.html`]:
    "main esr",
  [`${prefix("main")}/beta-docs/_not-found/index.html`]: "main not found",
};

async function fetchPath(path: string) {
  const calls: string[] = [];
  const get = async (pathname: string) => {
    calls.push(pathname);
    const body = pages[pathname];
    if (body === undefined) return null;
    return {
      statusCode: 200,
      stream: new Blob([body]).stream(),
      blob: { contentType: "text/html; charset=utf-8", etag: '"e"', size: body.length },
    };
  };
  const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
    redirects: realRules,
  });
  const response = await handler(new Request(`https://docs.example/beta-docs${path}`));
  return { response, body: await response.text(), calls };
}

test("a dotted segment becomes the engine's slug; anything else is left alone", () => {
  assert.equal(
    dottedSlugPath("/install/releases/esr-2.24-2.29-upgrade"),
    "/install/releases/esr-2-24-2-29-upgrade",
  );
  assert.equal(
    dottedSlugPath("/install/releases/esr-2.24-2.29-upgrade/"),
    "/install/releases/esr-2-24-2-29-upgrade/",
  );
  assert.equal(
    dottedSlugPath("/install/releases/esr-2.24-2.29-upgrade.md"),
    "/install/releases/esr-2-24-2-29-upgrade.md",
  );
  for (const rest of [
    "/admin/users",
    "/images/logo.png",
    "/llms.txt",
    "/install/releases/esr-2-24-2-29-upgrade",
    "/install/%2e2.24/x",
    "/install/a%2F2.24",
  ]) {
    assert.equal(dottedSlugPath(rest), null, rest);
  }
});

test("the classic dotted ESR guide URLs redirect to the same version's page", async () => {
  const cases: Array<[string, string]> = [
    [
      "/install/releases/esr-2.24-2.29-upgrade",
      "/beta-docs/install/releases/esr-2-24-2-29-upgrade",
    ],
    [
      "/install/releases/esr-2.24-2.29-upgrade/",
      "/beta-docs/install/releases/esr-2-24-2-29-upgrade/",
    ],
    [
      "/v2.37/install/releases/esr-2.24-2.29-upgrade",
      "/beta-docs/v2.37/install/releases/esr-2-24-2-29-upgrade",
    ],
    [
      "/v2.36/install/releases/esr-2.29-2.34-upgrade?x=1",
      "/beta-docs/v2.36/install/releases/esr-2-29-2-34-upgrade?x=1",
    ],
    [
      "/@main/install/operate/upgrade/esr-2.24-2.29-upgrade",
      "/beta-docs/@main/install/operate/upgrade/esr-2-24-2-29-upgrade",
    ],
    [
      "/@main/install/releases/esr-2.24-2.29-upgrade",
      "/beta-docs/@main/install/operate/upgrade/esr-2-24-2-29-upgrade",
    ],
    [
      "/install/releases/esr-2.24-2.29-upgrade.md",
      "/beta-docs/install/releases/esr-2-24-2-29-upgrade.md",
    ],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), location, path);
    const followed = await fetchPath(location.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, location);
  }
});

test("a dotted path whose slug is no page in that version is a miss, and a missed file is not probed again", async () => {
  for (const path of [
    "/v2.36/install/releases/esr-2.24-2.29-upgrade",
    "/v2.36/install/releases/esr-2.99-3.00-upgrade",
  ]) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
  }
  const { response, calls } = await fetchPath("/v2.36/images/logo.png");
  assert.equal(response.status, 404);
  assert.deepEqual(
    calls.filter((key) => key.includes("logo-png")),
    [],
  );
});
