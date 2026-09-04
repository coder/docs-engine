import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveKey, isArchiveDeployment, responseHeadersFor, serveArchive } from "./archive.js";

const deployment = "https://abc123.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";

test("archive deployments are recognised by host", () => {
  assert.equal(isArchiveDeployment(deployment), true);
  assert.equal(isArchiveDeployment("https://coder-docs-prod.coderite.app"), false);
});

test("archiveKey joins the prefix and the object path", () => {
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" }), {
    kind: "object",
    key: "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html",
  });
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin", versionId: "2.36" }), {
    kind: "redirect",
    location: "/beta-docs/@2.36/admin/",
  });
});

test("response headers carry the security set and the cache rule", () => {
  const asset = responseHeadersFor("versions/x/_next/static/chunks/a.js", "text/javascript; charset=utf-8");
  assert.equal(asset.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(asset.get("x-content-type-options"), "nosniff");
  assert.match(asset.get("content-security-policy") ?? "", /script-src 'self' 'unsafe-inline'/);
  const page = responseHeadersFor("versions/x/beta-docs/admin/index.html", "text/html; charset=utf-8");
  assert.equal(page.get("cache-control"), "public, max-age=60");
  const svg = responseHeadersFor("versions/x/beta-docs/images/logo.svg", "image/svg+xml");
  assert.match(svg.get("content-security-policy") ?? "", /^sandbox; frame-ancestors 'self'$/);
});

function fakeGet(store: Record<string, { body: string; contentType: string; etag: string }>) {
  const calls: { pathname: string; options: unknown }[] = [];
  const get = async (pathname: string, options: { ifNoneMatch?: string }) => {
    calls.push({ pathname, options });
    const hit = store[pathname];
    if (!hit) return null;
    const blob = { contentType: hit.contentType, etag: hit.etag, size: hit.body.length };
    if (options.ifNoneMatch === hit.etag) return { statusCode: 304, stream: null, blob };
    return { statusCode: 200, stream: new Blob([hit.body]).stream(), blob };
  };
  return { get: get as never, calls };
}

test("serveArchive streams an object with headers, honours If-None-Match, redirects, and misses", async () => {
  const key = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get } = fakeGet({ [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' } });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const ok = await serveArchive(target, new Request("https://docs.example/beta-docs/@2.36/admin/"), { get });
  assert.equal(ok?.status, 200);
  assert.equal(ok?.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(ok?.headers.get("etag"), '"e1"');
  assert.equal(await ok?.text(), "<html>ok</html>");
  const notModified = await serveArchive(target, new Request("https://docs.example/x", { headers: { "if-none-match": '"e1"' } }), { get });
  assert.equal(notModified?.status, 304);
  const redirect = await serveArchive({ ...target, path: "/beta-docs/@2.36/admin" }, new Request("https://docs.example/x"), { get });
  assert.equal(redirect?.status, 308);
  assert.equal(redirect?.headers.get("location"), "/beta-docs/@2.36/admin/");
  const miss = await serveArchive({ ...target, path: "/beta-docs/@2.36/nope/" }, new Request("https://docs.example/x"), { get });
  assert.equal(miss, null);
});
