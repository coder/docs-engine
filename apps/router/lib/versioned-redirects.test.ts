import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEV_KEY,
  type ManifestReader,
  lineKey,
  parseManifestItems,
  tagKey,
} from "@coder/docs-manifest";
import { createArchiveHandler } from "./archive-handler.js";
import type { DocsRedirect } from "./redirects.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const prefix = (id: string) => `versions/${id}/${SHA}`;
const published = { sha: SHA, publishedAt: "2026-09-30T10:00:00Z" };

const manifest = parseManifestItems({
  [lineKey("2.37")]: {
    ...published,
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    deployment: `${STORE}/${prefix("2.37")}`,
  },
  [lineKey("2.38")]: {
    ...published,
    id: "2.38",
    label: "v2.38",
    ref: "release/2.38",
    deployment: `${STORE}/${prefix("2.38")}`,
  },
  [tagKey("2.38.1")]: {
    ...published,
    id: "2.38.1",
    line: "2.38",
    ref: "v2.38.1",
    deployment: `${STORE}/${prefix("2.38.1")}`,
  },
  [DEV_KEY]: { ...published, id: "main", ref: "main", deployment: `${STORE}/${prefix("main")}` },
  mainline: "2.37",
});

const rules: DocsRedirect[] = [
  { source: "/docs/templates", destination: "/docs/admin/templates", permanent: true },
  {
    source: "/docs/networking/:path([A-Za-z0-9._-]+)*",
    destination: "/docs/admin/networking/:path*",
    permanent: true,
  },
  { source: "/docs/retired", destination: "/docs/nowhere", permanent: true },
  {
    source: "/docs/contributing",
    destination: "https://github.com/coder/coder/blob/main/CONTRIBUTING.md",
    permanent: true,
  },
  { source: "/docs/@main/old-cli", destination: "/docs/@main/new-cli", permanent: true },
];

// Each version has the moved page; the tag still has the old one too.
const pages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/admin/templates/index.html`]: "2.37 templates",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/templates/index.html`]: "2.38 templates",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/networking/port-forwarding/index.html`]: "2.38 pf",
  [`${prefix("2.38")}/beta-docs/_not-found/index.html`]: "2.38 not found",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/templates/index.html`]: "2.38.1 old templates",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/admin/templates/index.html`]: "2.38.1 templates",
  [`${prefix("main")}/beta-docs/@main/admin/templates/index.html`]: "main templates",
};

async function fetchPath(path: string) {
  const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };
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
  const serve = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
    redirects: rules,
  });
  const response = await serve(new Request(`https://docs.example/beta-docs${path}`));
  return { response, body: await response.text(), calls };
}

test("a moved page under a version prefix redirects to the same version's new page", async () => {
  const cases: Array<[string, string]> = [
    ["/v2.38/templates", "/beta-docs/v2.38/admin/templates"],
    ["/v2.38/templates/", "/beta-docs/v2.38/admin/templates"],
    ["/v2.38/templates?x=1", "/beta-docs/v2.38/admin/templates?x=1"],
    ["/@2.38/templates", "/beta-docs/v2.38/admin/templates"],
    ["/@main/templates", "/beta-docs/@main/admin/templates"],
    ["/v2.37/templates", "/beta-docs/v2.37/admin/templates"],
    ["/v2.38/networking/port-forwarding", "/beta-docs/v2.38/admin/networking/port-forwarding"],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get("location"), location, path);
    const followed = await fetchPath(location.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, location);
  }
});

test("a version that still has the old page serves it", async () => {
  const { response, body } = await fetchPath("/@v2.38.1/templates");
  assert.equal(response.status, 200);
  assert.equal(body, "2.38.1 old templates");
});

test("a version that lacks the new page gets its not-found page, not a redirect", async () => {
  for (const path of [
    "/v2.38/retired",
    "/@main/networking/port-forwarding",
    "/v2.38/networking/no-such-page",
  ]) {
    const { response, body } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.match(body, /not found/, path);
  }
});

test("only unversioned on-site rules apply under a prefix, and unprefixed paths are left to Next", async () => {
  for (const path of [
    "/v2.38/contributing",
    "/v2.38/@main/old-cli",
    "/@main/@main/old-cli",
    "/templates",
  ]) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
  }
});

test("crafted paths under a prefix never redirect", async () => {
  for (const path of [
    "/v2.38/networking//evil.example",
    "/v2.38/networking/%2F%2Fevil.example",
    "/v2.38/networking/%5Cevil.example",
    "/v2.38/networking/user@evil.example",
    "/v2.38/networking/%2E%2E/%2E%2E/admin/templates",
  ]) {
    const { response } = await fetchPath(path);
    assert.notEqual(response.status, 301, path);
    assert.equal(response.headers.has("location"), false, path);
  }
});

test("a HEAD request redirects the same way a GET does", async () => {
  const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };
  const get = async (pathname: string) => {
    const body = pages[pathname];
    if (body === undefined) return null;
    return {
      statusCode: 200,
      stream: new Blob([body]).stream(),
      blob: { contentType: "text/html; charset=utf-8", etag: '"e"', size: body.length },
    };
  };
  const serve = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
    redirects: rules,
  });
  const response = await serve(
    new Request("https://docs.example/beta-docs/v2.38/templates", { method: "HEAD" }),
  );
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "/beta-docs/v2.38/admin/templates");
});
