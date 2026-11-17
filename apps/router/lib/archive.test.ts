import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifestItems, resolveRoute } from "@coder/docs-manifest";
import {
  type ArchiveDeps,
  archiveKey,
  isArchiveDeployment,
  isStoreKeyRefusal,
  isTransientStoreFailure,
  responseHeadersFor,
  serveArchive,
  storeRetryDelayMs,
} from "./archive.js";

const deployment =
  "https://abc123.private.blob.vercel-storage.com/versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";

test("only a 429 or a 5xx from the store is transient; a 403 or a key refusal is not", () => {
  const failure = (status: string) => new Error(`Vercel Blob: Failed to fetch blob: ${status}`);
  for (const status of ["429 Too Many Requests", "500 Internal Server Error"]) {
    assert.equal(isTransientStoreFailure(failure(status)), true, status);
  }
  for (const status of ["502", "503", "504"]) {
    assert.equal(isTransientStoreFailure(failure(status)), true, status);
  }
  for (const status of [
    "400 Bad Request",
    "403 Forbidden",
    "414 URI Too Long",
    "401 Unauthorized",
    "404",
  ]) {
    assert.equal(isTransientStoreFailure(failure(status)), false, status);
  }
  assert.equal(isStoreKeyRefusal(failure("414 URI Too Long")), true);
  assert.equal(
    isTransientStoreFailure(new Error("the store did not answer within 10000 ms")),
    false,
  );
  assert.equal(isTransientStoreFailure("Failed to fetch blob: 503"), false);
});

test("the retry waits double from 100 ms and stay under 400 ms", () => {
  assert.equal(
    storeRetryDelayMs(1, () => 0),
    100,
  );
  assert.equal(
    storeRetryDelayMs(1, () => 0.999),
    199,
  );
  assert.equal(
    storeRetryDelayMs(2, () => 0),
    200,
  );
  assert.equal(
    storeRetryDelayMs(2, () => 0.999),
    399,
  );
});

test("archive deployments are recognised by host", () => {
  assert.equal(isArchiveDeployment(deployment), true);
  assert.equal(isArchiveDeployment("https://docs.example.com"), false);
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
  // The same rule under the name Vercel forwards to the CDN in front of the
  // router instead of consuming, so that edge can cache on it too.
  assert.equal(asset.get("cdn-cache-control"), "public, max-age=31536000, immutable");
  assert.equal(asset.get("x-content-type-options"), "nosniff");
  const page = responseHeadersFor(
    "versions/x/beta-docs/admin/index.html",
    "text/html; charset=utf-8",
  );
  assert.equal(
    page.get("cache-control"),
    "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
  );
  assert.equal(page.get("cdn-cache-control"), page.get("cache-control"));
  assert.match(page.get("content-security-policy") ?? "", /script-src 'self' 'unsafe-inline'/);
});

const SANDBOX = "sandbox; frame-ancestors 'self'";

test("only an HTML page gets the page policy; every other object is sandboxed, whatever its case", () => {
  // The publisher lower-cases the extension to pick the stored type, so
  // `x.SVG` is `image/svg+xml` and must not run script on this origin.
  for (const name of ["logo.svg", "logo.SVG", "logo.Svg"]) {
    const svg = responseHeadersFor(`versions/x/beta-docs/images/${name}`, "image/svg+xml");
    assert.equal(svg.get("content-security-policy"), SANDBOX, name);
  }
  for (const [name, type] of [
    ["sitemap.xml", "application/xml"],
    ["api/search", "application/json; charset=utf-8"],
    ["llms.txt", "text/plain; charset=utf-8"],
    ["images/admin/secret-metadata.PNG", "image/png"],
    ["_next/static/chunks/a.js", "text/javascript; charset=utf-8"],
  ] as const) {
    const headers = responseHeadersFor(`versions/x/beta-docs/${name}`, type);
    assert.equal(headers.get("content-security-policy"), SANDBOX, name);
  }
  for (const name of ["admin/index.html", "admin/INDEX.HTML"]) {
    const headers = responseHeadersFor(`versions/x/beta-docs/${name}`, "text/html; charset=utf-8");
    assert.match(
      headers.get("content-security-policy") ?? "",
      /^script-src 'self' 'unsafe-inline'/,
    );
  }
});

test("a 304 for an upper-case SVG is sandboxed like its 200, though it carries no type", async () => {
  const key = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce/beta-docs/@2.36/images/x.SVG";
  const { get } = fakeGet({
    [key]: { body: "<svg/>", contentType: "image/svg+xml", etag: '"s1"' },
  });
  const target = { deployment, path: "/beta-docs/@2.36/images/x.SVG", versionId: "2.36" };
  const ok = await serveArchive(target, new Request("https://docs.example/x"), { get });
  assert.equal(ok?.status, 200);
  assert.equal(ok?.headers.get("content-security-policy"), SANDBOX);
  const notModified = await serveArchive(
    target,
    new Request("https://docs.example/x", { headers: { "if-none-match": '"s1"' } }),
    { get },
  );
  assert.equal(notModified?.status, 304);
  assert.equal(notModified?.headers.get("content-security-policy"), SANDBOX);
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
  // Reads go through the Blob store's CDN cache: every key is immutable per
  // publish, and the one in-place rewrite (an emergency tag republish) is
  // covered by the store's own overwrite propagation. `useCache: false` would
  // send every miss at the router's edge to origin storage.
  assert.equal(calls[0]?.options.useCache, undefined);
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
  assert.equal(
    notModified?.headers.get("cache-control"),
    "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
  );
  assert.equal(notModified?.headers.get("x-content-type-options"), "nosniff");
  assert.match(
    notModified?.headers.get("content-security-policy") ?? "",
    /^script-src 'self' 'unsafe-inline'/,
  );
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
    "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
  );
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
  assert.equal(
    response?.headers.get("cache-control"),
    "public, max-age=0, s-maxage=60, stale-while-revalidate=300",
  );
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

test("the publisher's and build's root objects are never served, however the name is spelled", async () => {
  const prefix = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const object = { body: "{}", contentType: "application/json", etag: '"b1"' };
  const { get, calls } = fakeGet({
    [`${prefix}/_publish.json`]: object,
    [`${prefix}/_objects.json`]: object,
    [`${prefix}/_redirects.json`]: object,
    [`${prefix}/%5Fobjects.json`]: object,
    [`${prefix}/%5fobjects.json`]: object,
    [`${prefix}/%E0%A4%A.json`]: object,
    [`${prefix}/_next/static/a.js`]: { ...object, contentType: "text/javascript" },
  });
  for (const path of [
    "/_publish.json",
    "/_objects.json",
    "/_redirects.json",
    "/%5Fobjects.json",
    "/%5fobjects.json",
    "/%E0%A4%A.json",
  ]) {
    const target = { deployment, path, versionId: "2.36" };
    assert.equal(
      await serveArchive(target, new Request("https://docs.example/x"), { get }),
      null,
      path,
    );
  }
  assert.deepEqual(calls, []);
  const asset = await serveArchive(
    { deployment, path: "/_next/static/a.js", versionId: "2.36" },
    new Request("https://docs.example/x"),
    { get },
  );
  assert.equal(asset?.status, 200);
});

test("the object index gates unlisted keys but not the build's own assets under its base path", async () => {
  const prefix = "versions/2.36/5627dae63cb058e4c0b4f3eb2019437ad3c268ce";
  const object = { body: "x", contentType: "text/javascript", etag: '"a1"' };
  const { get, calls } = fakeGet({
    [`${prefix}/docs/_next/static/a.js`]: object,
    [`${prefix}/docs/page.js`]: object,
  });
  const objectIndex = { keys: async () => new Set<string>(), basePath: "/docs" };
  const request = () => new Request("https://docs.example/x");
  const asset = { deployment, path: "/docs/_next/static/a.js", versionId: "2.36" };
  assert.equal((await serveArchive(asset, request(), { get, objectIndex }))?.status, 200);
  const unlisted = { deployment, path: "/docs/page.js", versionId: "2.36" };
  assert.equal(await serveArchive(unlisted, request(), { get, objectIndex }), null);
  assert.equal(calls.length, 1);
  // @ts-expect-error An object index without its base path would gate the build's own assets.
  const withoutBase: ArchiveDeps["objectIndex"] = { keys: objectIndex.keys };
  assert.ok(withoutBase);
});

test("a key the store would refuse (a control character, or over its 950-character limit) is refused before any store call", async () => {
  const { get, calls } = fakeGet({});
  const longest = (length: number) => {
    const base = archiveKey({ deployment, path: "/.js", versionId: "2.36" }).key.length;
    return `/${"a".repeat(length - base)}.js`;
  };
  for (const path of ["/a%00b/", "/a%0Ab/", "/a%1Fb.js", "/a%7Fb.js", longest(951)]) {
    const target = { deployment, path, versionId: "2.36" };
    assert.equal(await serveArchive(target, new Request("https://docs.example/x"), { get }), null);
  }
  assert.deepEqual(calls, []);
  const target = { deployment, path: longest(950), versionId: "2.36" };
  assert.equal(await serveArchive(target, new Request("https://docs.example/x"), { get }), null);
  assert.equal(calls.length, 1);
});
