import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifestItems, resolveRoute } from "@coder/docs-manifest";
import { archiveKey, isArchiveDeployment, responseHeadersFor, serveArchive } from "./archive.js";

const deployment =
  "https://abc123.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";

test("archive deployments are recognised by host", () => {
  assert.equal(isArchiveDeployment(deployment), true);
  assert.equal(isArchiveDeployment("https://coder-docs-prod.coderite.app"), false);
});

test("archiveKey joins the prefix and the object path", () => {
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" }), {
    kind: "object",
    key: "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html",
  });
  // A bare page path is the same object as its directory form: the proxy in
  // front of the router strips trailing slashes, so a redirect would loop.
  assert.deepEqual(archiveKey({ deployment, path: "/beta-docs/@2.36/admin", versionId: "2.36" }), {
    kind: "object",
    key: "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html",
  });
});

test("a bare version root resolves to that version's index.html, the request coder.com forwards", () => {
  // coder.com strips the trailing slash, so the router only ever sees
  // `/beta-docs/@2.36` for a version's landing page; a non-mainline version
  // keeps its prefix in the target path, whose last segment is the dotted id.
  const manifest = parseManifestItems({
    "line_2-37": {
      id: "2.37",
      label: "v2.37",
      ref: "release/2.37",
      sha: "a".repeat(40),
      deployment: `https://abc123.private.blob.vercel-storage.com/versions/2.37/${"a".repeat(40)}`,
      publishedAt: "2026-09-21T00:00:00Z",
    },
    "line_2-36": {
      id: "2.36",
      label: "v2.36",
      ref: "release/2.36",
      sha: "5627dae63cb058e4c0b4f3eb2019437ad3c268ce",
      deployment,
      publishedAt: "2026-09-21T00:00:00Z",
    },
    mainline: "2.37",
  });
  const target = resolveRoute("/beta-docs/@2.36", manifest, { basePath: "/beta-docs" });
  assert.ok(target);
  assert.deepEqual(archiveKey(target), {
    kind: "object",
    key: "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/index.html",
  });
});

test("response headers carry the security set and the cache rule", () => {
  const asset = responseHeadersFor(
    "versions/x/_next/static/chunks/a.js",
    "text/javascript; charset=utf-8",
  );
  assert.equal(asset.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(asset.get("x-content-type-options"), "nosniff");
  assert.match(asset.get("content-security-policy") ?? "", /script-src 'self' 'unsafe-inline'/);
  assert.match(asset.get("content-security-policy") ?? "", /'wasm-unsafe-eval'/);
  assert.ok(!asset.get("content-security-policy")?.includes("'unsafe-eval'"));
  const page = responseHeadersFor(
    "versions/x/beta-docs/admin/index.html",
    "text/html; charset=utf-8",
  );
  assert.equal(page.get("cache-control"), "public, max-age=60");
  const svg = responseHeadersFor("versions/x/beta-docs/images/logo.svg", "image/svg+xml");
  assert.match(svg.get("content-security-policy") ?? "", /^sandbox; frame-ancestors 'self'$/);
});

type FakeOptions = { ifNoneMatch?: string; useCache?: boolean };

function fakeGet(store: Record<string, { body: string; contentType: string; etag: string }>) {
  const calls: { pathname: string; options: FakeOptions }[] = [];
  const cancelled: string[] = [];
  const get = async (pathname: string, options: FakeOptions) => {
    calls.push({ pathname, options });
    const hit = store[pathname];
    if (!hit) return null;
    const blob = { contentType: hit.contentType, etag: hit.etag, size: hit.body.length };
    if (options.ifNoneMatch === hit.etag) return { statusCode: 304, stream: null, blob };
    // A hand-built stream rather than Blob.stream(), so a test can see whether
    // a body the router never sends was released or left orphaned.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(hit.body));
        controller.close();
      },
      cancel() {
        cancelled.push(pathname);
      },
    });
    return { statusCode: 200, stream, blob };
  };
  return { get: get as never, calls, cancelled };
}

test("serveArchive streams an object with headers, honours If-None-Match, serves bare page paths, and misses", async () => {
  const key =
    "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get, calls } = fakeGet({
    [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' },
  });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const ok = await serveArchive(
    target,
    new Request("https://docs.example/beta-docs/@2.36/admin/"),
    { get },
  );
  assert.equal(ok?.status, 200);
  // The one archive path that rewrites a prefix in place (an emergency tag
  // republish) is invisible through the SDK's cache, so reads must bypass it.
  assert.equal(calls[0]?.options.useCache, false);
  assert.equal(ok?.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(ok?.headers.get("etag"), '"e1"');
  assert.equal(await ok?.text(), "<html>ok</html>");
  const notModified = await serveArchive(
    target,
    new Request("https://docs.example/x", { headers: { "if-none-match": '"e1"' } }),
    { get },
  );
  assert.equal(notModified?.status, 304);
  const bare = await serveArchive(
    { ...target, path: "/beta-docs/@2.36/admin" },
    new Request("https://docs.example/x"),
    { get },
  );
  assert.equal(bare?.status, 200);
  assert.equal(await bare?.text(), "<html>ok</html>");
  const miss = await serveArchive(
    { ...target, path: "/beta-docs/@2.36/nope/" },
    new Request("https://docs.example/x"),
    { get },
  );
  assert.equal(miss, null);
});

test("a 304 carries no Content-Type, only the ETag, cache rule, and security headers", async () => {
  const key =
    "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get } = fakeGet({
    [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' },
  });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const notModified = await serveArchive(
    target,
    new Request("https://docs.example/x", { headers: { "if-none-match": '"e1"' } }),
    { get },
  );
  assert.equal(notModified?.status, 304);
  assert.equal(notModified?.headers.has("content-type"), false);
  assert.equal(notModified?.headers.get("etag"), '"e1"');
  assert.equal(notModified?.headers.get("cache-control"), "public, max-age=60");
  assert.equal(notModified?.headers.get("x-content-type-options"), "nosniff");
});

test("the containment guard rejects unsafe path segments before ever calling get()", async () => {
  const { get, calls } = fakeGet({});
  const traversalViaEncodedSlash = {
    deployment,
    path: "/@2.38/..%2f..%2fx/index.html",
    versionId: "2.38",
  };
  const dotDotSegment = { deployment, path: "/@2.38/%2e%2e/x/", versionId: "2.38" };
  const blocked1 = await serveArchive(
    traversalViaEncodedSlash,
    new Request("https://docs.example/x"),
    { get },
  );
  const blocked2 = await serveArchive(dotDotSegment, new Request("https://docs.example/x"), {
    get,
  });
  assert.equal(blocked1, null);
  assert.equal(blocked2, null);
  assert.equal(calls.length, 0);
});

test("only GET and HEAD are served; other methods get 405, and HEAD gets no body", async () => {
  const key =
    "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get, cancelled } = fakeGet({
    [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: '"e1"' },
  });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const posted = await serveArchive(
    target,
    new Request("https://docs.example/x", { method: "POST" }),
    { get },
  );
  assert.equal(posted?.status, 405);
  assert.equal(posted?.headers.get("allow"), "GET, HEAD");
  const headed = await serveArchive(
    target,
    new Request("https://docs.example/x", { method: "HEAD" }),
    { get },
  );
  assert.equal(headed?.status, 200);
  assert.equal(headed?.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await headed?.text(), "");
  // HEAD is the version picker's hot path: the body it never sends must be
  // released, not left attached to the function.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(cancelled, [key]);
});

test("_next/static immutability is anchored to its position after the version's prefix", () => {
  const prefix = "versions/x";
  assert.equal(
    responseHeadersFor(
      "versions/x/beta-docs/@2.36/_next/static/a.js",
      "text/javascript; charset=utf-8",
      prefix,
    ).get("cache-control"),
    "public, max-age=31536000, immutable",
  );
  assert.equal(
    responseHeadersFor(
      "versions/x/_next/static/a.js",
      "text/javascript; charset=utf-8",
      prefix,
    ).get("cache-control"),
    "public, max-age=31536000, immutable",
  );
  assert.equal(
    responseHeadersFor(
      "versions/x/beta-docs/@2.36/docs/_next/static/a.js",
      "text/javascript; charset=utf-8",
      prefix,
    ).get("cache-control"),
    "public, max-age=60",
  );
});

test("semantic search content hashes are immutable while its manifest can change", () => {
  const prefix = "versions/x";
  const base = `${prefix}/beta-docs/@2.36/api/search-semantic`;
  const digest = "a".repeat(64);
  for (const file of ["worker.js", "chunks.json", "vectors.f32", "wasm/ort.mjs", "wasm/ort.wasm", "models/revision/Xenova/model/onnx/model_quantized.onnx"]) {
    const headers = responseHeadersFor(`${base}/immutable/${digest}/${file}`, "application/octet-stream", prefix);
    assert.equal(headers.get("cache-control"), "public, max-age=31536000, immutable");
  }
  for (const key of [`${base}/manifest.json`, `${base}/immutable/not-a-hash/worker.js`, `${prefix}/beta-docs/@2.36/docs/api/search-semantic/immutable/${digest}/worker.js`]) {
    assert.equal(responseHeadersFor(key, "application/json", prefix).get("cache-control"), "public, max-age=60");
  }
});

test("semantic search files resolve under the requesting archive version and retain wasm MIME", async () => {
  const path = `/beta-docs/@2.36/api/search-semantic/immutable/${"a".repeat(64)}/wasm/ort.wasm`;
  const key = `versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce${path}`;
  const target = { deployment, path, versionId: "2.36" };
  assert.deepEqual(archiveKey(target), { kind: "object", key });
  const { get } = fakeGet({ [key]: { body: "wasm bytes", contentType: "application/wasm", etag: '"w1"' } });
  const response = await serveArchive(target, new Request(`https://docs.example${path}`), { get });
  assert.equal(response?.status, 200);
  assert.equal(response?.headers.get("content-type"), "application/wasm");
  assert.equal(response?.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("an empty ETag is omitted rather than echoed", async () => {
  const key =
    "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/admin/index.html";
  const { get } = fakeGet({
    [key]: { body: "<html>ok</html>", contentType: "text/html; charset=utf-8", etag: "" },
  });
  const target = { deployment, path: "/beta-docs/@2.36/admin/", versionId: "2.36" };
  const ok = await serveArchive(target, new Request("https://docs.example/x"), { get });
  assert.equal(ok?.status, 200);
  assert.equal(ok?.headers.has("etag"), false);
});

test("a markdown twin is served as the plain text the archive recorded, never sniffed", async () => {
  const prefix = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const key = `${prefix}/beta-docs/@2.36/admin/users.md`;
  const { get } = fakeGet({
    [key]: { body: "# Users\n\nbody\n", contentType: "text/markdown; charset=utf-8", etag: '"m1"' },
  });
  const target = { deployment, path: "/beta-docs/@2.36/admin/users.md", versionId: "2.36" };
  assert.deepEqual(archiveKey(target), { kind: "object", key });
  const response = await serveArchive(
    target,
    new Request("https://docs.example/beta-docs/@2.36/admin/users.md"),
    { get },
  );
  assert.equal(response?.status, 200);
  // The plain-text channel: the type is the one the publish laid down, and
  // `nosniff` keeps a browser from rendering corpus markdown as HTML.
  assert.equal(response?.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(response?.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response?.headers.get("cache-control"), "public, max-age=60");
  assert.equal(await response?.text(), "# Users\n\nbody\n");
});

test("the llms index files resolve as objects under their version's own prefix", () => {
  const prefix = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  for (const file of ["llms.txt", "llms-full.txt"]) {
    assert.deepEqual(
      archiveKey({ deployment, path: `/beta-docs/@2.36/${file}`, versionId: "2.36" }),
      { kind: "object", key: `${prefix}/beta-docs/@2.36/${file}` },
    );
  }
  const headers = responseHeadersFor(
    `${prefix}/beta-docs/@2.36/llms.txt`,
    "text/plain; charset=utf-8",
  );
  assert.equal(headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
});
