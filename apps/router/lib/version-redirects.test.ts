import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  MAX_VERSION_REDIRECTS_BYTES,
  type ManifestReader,
  type VersionRedirect,
  lineKey,
  parseManifestItems,
  serializeVersionRedirects,
  tagKey,
} from "@coder/docs-manifest";
import { createArchiveHandler } from "./archive-handler.js";
import type { DocsRedirect } from "./redirects.js";
import { ABSENT_TTL_MS, PRESENT_TTL_MS } from "./version-rules.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const prefix = (id: string) => `versions/${id}/${SHA}`;
const published = { sha: SHA, publishedAt: "2026-09-30T10:00:00Z", layout: CANONICAL_LAYOUT };

const entry = (id: string, extra: object) => ({
  ...published,
  id,
  deployment: `${STORE}/${prefix(id)}`,
  ...extra,
});
const items: Record<string, unknown> = {
  [lineKey("2.37")]: entry("2.37", { label: "v2.37", ref: "release/2.37" }),
  [lineKey("2.38")]: entry("2.38", { label: "v2.38", ref: "release/2.38" }),
  [tagKey("2.38.1")]: entry("2.38.1", { line: "2.38", ref: "v2.38.1" }),
  [DEV_KEY]: entry("main", { ref: "main" }),
  mainline: "2.37",
};
const manifest = parseManifestItems(items);

const rule = (source: string, destination: string, permanent = true): VersionRedirect => ({
  source,
  destination,
  permanent,
});
const artifact = (...rules: VersionRedirect[]) => serializeVersionRedirects(rules);

// Every version's own rules, none shared with another.
const rules238 = [
  rule("templates", "admin/templates"),
  rule("ai-coder/ai-bridge/*", "ai-coder/ai-gateway/*"),
  rule("old-tutorials/*", "tutorials"),
  rule("admin/live", "admin/templates"),
  rule("old/*", "/", false),
  rule("contributing", "https://github.com/coder/coder/blob/main/CONTRIBUTING.md"),
  rule("legacy", "admin/gone"),
  rule("frag", "admin/templates#web-ides"),
  rule("frag-missing", "admin/gone#web-ides"),
  rule("chain/a", "chain/b"),
  rule("chain/b", "chain/c"),
  rule("chain/c", "chain/d"),
  rule("chain/d", "chain/e"),
  rule("chain/e", "admin/templates"),
  rule("loop/a", "loop/b"),
  rule("loop/b", "loop/a"),
];
const rulesMain = [rule("templates", "admin/main-only"), rule("only-main", "admin/templates")];

const store: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/admin/templates/index.html`]: "2.37 templates",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.37")}/_redirects.json`]: artifact(rule("mainline-old", "admin/templates")),
  [`${prefix("2.38")}/beta-docs/v2.38/admin/templates/index.html`]: "2.38 templates",
  [`${prefix("2.38")}/beta-docs/v2.38/ai-coder/ai-gateway/index.html`]: "2.38 gateway",
  [`${prefix("2.38")}/beta-docs/v2.38/ai-coder/ai-gateway/clients/index.html`]: "2.38 clients",
  [`${prefix("2.38")}/beta-docs/v2.38/tutorials/index.html`]: "2.38 tutorials",
  [`${prefix("2.38")}/beta-docs/v2.38/admin/live/index.html`]: "2.38 live",
  [`${prefix("2.38")}/beta-docs/_not-found/index.html`]: "2.38 not found",
  [`${prefix("2.38")}/_redirects.json`]: artifact(...rules238),
  [`${prefix("2.38.1")}/beta-docs/@v2.38.1/admin/templates/index.html`]: "2.38.1 templates",
  [`${prefix("2.38.1")}/beta-docs/_not-found/index.html`]: "2.38.1 not found",
  [`${prefix("2.38.1")}/_redirects.json`]: artifact(),
  [`${prefix("main")}/beta-docs/@main/admin/main-only/index.html`]: "main only",
  [`${prefix("main")}/beta-docs/@main/admin/templates/index.html`]: "main templates",
  [`${prefix("main")}/beta-docs/_not-found/index.html`]: "main not found",
  [`${prefix("main")}/_redirects.json`]: artifact(...rulesMain),
  [`${prefix("2.37")}/beta-docs/admin/templates.md`]: "2.37 templates twin",
  [`${prefix("2.38")}/beta-docs/v2.38/index.md`]: "2.38 home twin",
  [`${prefix("2.38")}/beta-docs/v2.38/admin/templates.md`]: "2.38 templates twin",
  [`${prefix("2.38")}/beta-docs/v2.38/ai-coder/ai-gateway/clients.md`]: "2.38 clients twin",
  [`${prefix("2.38")}/beta-docs/v2.38/tutorials.md`]: "2.38 tutorials twin",
  [`${prefix("main")}/beta-docs/@main/admin/main-only.md`]: "main only twin",
};

type Getter = (pathname: string) => Promise<unknown>;

function storeGetter(objects: Record<string, string>, calls: string[] = []): Getter {
  return async (pathname) => {
    calls.push(pathname);
    const body = objects[pathname];
    if (body === undefined) return null;
    return {
      statusCode: 200,
      stream: new Blob([body]).stream(),
      blob: { contentType: "text/html; charset=utf-8", etag: '"e"', size: body.length },
    };
  };
}

// A scheme rule, as the engine's static file keeps them.
const staticRules: DocsRedirect[] = [
  {
    source: "/docs/networking/:path([A-Za-z0-9._-]+)*",
    destination: "/docs/admin/networking/:path*",
    permanent: true,
  },
];

/** Each version's `_objects.json`, recording every fixture object under its prefix as the publisher does. */
function withObjectIndexes(objects: Record<string, string>): Record<string, string> {
  const indexes = ["2.37", "2.38", "2.38.1", "main"].map((id) => {
    const files = Object.keys(objects)
      .filter((key) => key.startsWith(`${prefix(id)}/`))
      .map((key) => [key.slice(prefix(id).length + 1), { sha256: "0".repeat(64), bytes: 1 }]);
    return [
      `${prefix(id)}/_objects.json`,
      JSON.stringify({ version: 1, files: Object.fromEntries(files) }),
    ];
  });
  return { ...objects, ...Object.fromEntries(indexes) };
}

function serve(
  options: {
    get?: Getter;
    objects?: Record<string, string>;
    now?: () => number;
    indexed?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const objects = options.objects ?? store;
  const get =
    options.get ?? storeGetter(options.indexed ? withObjectIndexes(objects) : objects, calls);
  const reader: ManifestReader = { read: async () => ({ manifest, fetchedAt: Date.now() }) };
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
    redirects: staticRules,
    now: options.now,
    // The fixtures without an index predate it, so the store answers every read as it did then.
    ...(options.indexed ? {} : { objectIndex: async () => null }),
  });
  return {
    calls,
    async fetch(path: string, method = "GET") {
      const response = await handler(
        new Request(`https://docs.example/beta-docs${path}`, { method }),
      );
      return { response, body: await response.text() };
    },
  };
}

const location = (response: Response) => response.headers.get("location");

test("a version applies its own rules on a miss: exact, wildcard, root, external", async () => {
  const { fetch } = serve();
  const cases: Array<[string, number, string]> = [
    ["/v2.38/templates", 308, "/beta-docs/v2.38/admin/templates"],
    ["/v2.38/templates/", 308, "/beta-docs/v2.38/admin/templates"],
    ["/v2.38/templates?x=1", 308, "/beta-docs/v2.38/admin/templates?x=1"],
    ["/v2.38/ai-coder/ai-bridge", 308, "/beta-docs/v2.38/ai-coder/ai-gateway"],
    ["/v2.38/ai-coder/ai-bridge/", 308, "/beta-docs/v2.38/ai-coder/ai-gateway"],
    ["/v2.38/ai-coder/ai-bridge/clients", 308, "/beta-docs/v2.38/ai-coder/ai-gateway/clients"],
    ["/v2.38/old-tutorials/a/b/c", 308, "/beta-docs/v2.38/tutorials"],
    ["/v2.38/old/anything", 307, "/beta-docs/v2.38"],
    ["/v2.38/contributing", 308, "https://github.com/coder/coder/blob/main/CONTRIBUTING.md"],
  ];
  for (const [path, status, to] of cases) {
    const { response } = await fetch(path);
    assert.equal(response.status, status, path);
    assert.equal(location(response), to, path);
  }
});

test("a version's own rules move a Markdown twin to the new page's twin", async () => {
  const { fetch } = serve();
  const cases: Array<[string, number, string]> = [
    ["/v2.38/templates.md", 308, "/beta-docs/v2.38/admin/templates.md"],
    ["/v2.38/templates.md?x=1", 308, "/beta-docs/v2.38/admin/templates.md?x=1"],
    [
      "/v2.38/ai-coder/ai-bridge/clients.md",
      308,
      "/beta-docs/v2.38/ai-coder/ai-gateway/clients.md",
    ],
    ["/v2.38/old-tutorials/a/b.md", 308, "/beta-docs/v2.38/tutorials.md"],
    ["/v2.38/frag.md", 308, "/beta-docs/v2.38/admin/templates.md"],
    ["/v2.38/old/anything.md", 307, "/beta-docs/v2.38/index.md"],
    ["/mainline-old.md", 308, "/beta-docs/admin/templates.md"],
    ["/@main/templates.md", 308, "/beta-docs/@main/admin/main-only.md"],
  ];
  for (const [path, status, to] of cases) {
    const { response } = await fetch(path);
    assert.equal(response.status, status, path);
    assert.equal(location(response), to, path);
    const followed = await fetch(to.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, to);
  }
  for (const path of ["/v2.38/contributing.md", "/v2.38/legacy.md", "/v2.38/frag-missing.md"]) {
    const { response } = await fetch(path);
    assert.equal(response.status, 404, path);
    assert.equal(location(response), null, path);
  }
});

test("a twin whose new twin is missing gets the not-found page, never the HTML page a wildcard rule names", async () => {
  const objects = Object.fromEntries(
    Object.entries(store).filter(([key]) => !key.endsWith("/v2.38/tutorials.md")),
  );
  const { fetch } = serve({ objects });
  const page = await fetch("/v2.38/old-tutorials/a/b");
  assert.equal(page.response.status, 308);
  assert.equal(location(page.response), "/beta-docs/v2.38/tutorials");
  const twin = await fetch("/v2.38/old-tutorials/a/b.md");
  assert.equal(twin.response.status, 404);
  assert.equal(location(twin.response), null);
});

test("a twin follows its page off site when the version's own rule for the page is external", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38")}/_redirects.json`]: artifact(
      rule("networking/port-forwarding", "https://coder.com/pricing"),
    ),
    [`${prefix("2.38")}/beta-docs/v2.38/admin/networking/port-forwarding/index.html`]: "2.38 pf",
    [`${prefix("2.38")}/beta-docs/v2.38/admin/networking/port-forwarding.md`]: "2.38 pf twin",
  };
  const { fetch } = serve({ objects });
  const page = await fetch("/v2.38/networking/port-forwarding");
  assert.equal(page.response.status, 308);
  assert.equal(location(page.response), "https://coder.com/pricing");
  const twin = await fetch("/v2.38/networking/port-forwarding.md");
  assert.equal(twin.response.status, 404);
  assert.equal(location(twin.response), null);
});

test("each addressing form of a version applies that version's rules", async () => {
  const { fetch } = serve();
  const cases: Array<[string, string]> = [
    ["/@main/templates", "/beta-docs/@main/admin/main-only"],
    ["/v2.37/mainline-old", "/beta-docs/v2.37/admin/templates"],
    ["/mainline-old", "/beta-docs/admin/templates"],
    ["/mainline-old/", "/beta-docs/admin/templates"],
  ];
  for (const [path, to] of cases) {
    const { response } = await fetch(path);
    assert.equal(response.status, 308, path);
    assert.equal(location(response), to, path);
    const followed = await fetch(to.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, to);
  }
});

test("beta's old @<id> forms apply the version's rules while they serve", async () => {
  const old = parseManifestItems(
    Object.fromEntries(
      Object.entries(items).map(([key, value]) => [
        key,
        typeof value === "object" && value !== null ? { ...value, layout: undefined } : value,
      ]),
    ),
  );
  const objects = {
    ...store,
    [`${prefix("2.38")}/beta-docs/@2.38/admin/templates/index.html`]: "2.38 templates",
  };
  const reader: ManifestReader = { read: async () => ({ manifest: old, fetchedAt: Date.now() }) };
  const handler = createArchiveHandler({
    getReader: () => reader,
    get: () => storeGetter(objects) as never,
    basePath: "/beta-docs",
  });
  const response = await handler(new Request("https://docs.example/beta-docs/@2.38/templates"));
  assert.equal(response.status, 308);
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates");
});

test("an exact external rule at the mainline root redirects off site", async () => {
  const objects = {
    ...store,
    [`${prefix("2.37")}/_redirects.json`]: artifact(rule("x", "https://coder.com/pricing")),
  };
  const { response } = await serve({ objects }).fetch("/x");
  assert.equal(response.status, 308);
  assert.equal(location(response), "https://coder.com/pricing");
});

test("a live page wins over a rule whose source names it", async () => {
  const { response, body } = await serve().fetch("/v2.38/admin/live");
  assert.equal(response.status, 200);
  assert.equal(body, "2.38 live");
});

test("a rule from one version never applies to another", async () => {
  const { fetch } = serve();
  for (const path of [
    "/v2.38/only-main",
    "/@main/ai-coder/ai-bridge",
    "/v2.37/templates",
    "/@v2.38.1/templates",
  ]) {
    const { response } = await fetch(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
  }
  // The same source in two versions goes to each version's own destination.
  const main = await fetch("/@main/templates");
  assert.equal(location(main.response), "/beta-docs/@main/admin/main-only");
  const line = await fetch("/v2.38/templates");
  assert.equal(location(line.response), "/beta-docs/v2.38/admin/templates");
});

test("a version with no rules object keeps the legacy behaviour exactly", async () => {
  const objects = { ...store };
  delete objects[`${prefix("2.38")}/_redirects.json`];
  const { fetch } = serve({ objects });
  // Its own rules are not applied.
  const own = await fetch("/v2.38/templates");
  assert.equal(own.response.status, 404);
  assert.equal(own.body, "2.38 not found");
  assert.equal(own.response.headers.get("cache-control")?.includes("no-store"), false);
  // The engine's static rules still are, probing the new page first.
  objects[`${prefix("2.38")}/beta-docs/v2.38/admin/networking/index.html`] = "2.38 networking";
  const moved = await fetch("/v2.38/networking");
  assert.equal(moved.response.status, 308);
  assert.equal(location(moved.response), "/beta-docs/v2.38/admin/networking");
});

test("an empty rules object means no version rules, and the static rules still apply", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38.1")}/beta-docs/@v2.38.1/admin/networking/index.html`]: "networking",
  };
  const { fetch } = serve({ objects });
  const own = await fetch("/@v2.38.1/templates");
  assert.equal(own.response.status, 404);
  assert.equal(own.body, "2.38.1 not found");
  const scheme = await fetch("/@v2.38.1/networking");
  assert.equal(scheme.response.status, 308);
  assert.equal(location(scheme.response), "/beta-docs/@v2.38.1/admin/networking");
});

test("the version's rules run before the static ones", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38")}/_redirects.json`]: artifact(rule("networking", "admin/templates")),
    [`${prefix("2.38")}/beta-docs/v2.38/admin/networking/index.html`]: "networking",
  };
  const { response } = await serve({ objects }).fetch("/v2.38/networking");
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates");
});

test("a version rule whose destination is missing falls through to the static rules", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38")}/_redirects.json`]: artifact(rule("networking/foo", "nowhere")),
    [`${prefix("2.38")}/beta-docs/v2.38/admin/networking/foo/index.html`]: "networking foo",
  };
  const { response } = await serve({ objects }).fetch("/v2.38/networking/foo?x=1");
  assert.equal(response.status, 308);
  assert.equal(location(response), "/beta-docs/v2.38/admin/networking/foo?x=1");
});

test("a destination the version's archive lacks is a not-found page, not a redirect", async () => {
  const { fetch } = serve();
  for (const path of ["/v2.38/legacy", "/v2.38/ai-coder/ai-bridge/missing"]) {
    const { response, body } = await fetch(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, "2.38 not found", path);
    assert.equal(response.headers.get("cache-control")?.includes("no-store"), false, path);
  }
});

test("the root destination needs no probe", async () => {
  const { fetch, calls } = serve();
  const { response } = await fetch("/v2.38/old/x");
  assert.equal(response.status, 307);
  assert.equal(
    calls.some((key) => key.endsWith("/beta-docs/v2.38/index.html")),
    false,
  );
});

test("a store failure while loading the rules answers not-found with no-store", async () => {
  const working = storeGetter(store);
  const get: Getter = async (pathname) => {
    if (pathname.endsWith("/_redirects.json")) throw new Error("store unavailable");
    return working(pathname);
  };
  const error = mock.method(console, "error", () => {});
  try {
    const { response, body } = await serve({ get }).fetch("/v2.38/templates");
    assert.equal(response.status, 404);
    assert.equal(response.headers.has("location"), false);
    assert.equal(body, "2.38 not found");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("cdn-cache-control"), "no-store");
  } finally {
    error.mock.restore();
  }
});

test("a failed load is not cached", async () => {
  const working = storeGetter(store);
  let failing = true;
  const get: Getter = async (pathname) => {
    if (failing && pathname.endsWith("/_redirects.json")) throw new Error("store unavailable");
    return working(pathname);
  };
  const error = mock.method(console, "error", () => {});
  try {
    const { fetch } = serve({ get });
    assert.equal((await fetch("/v2.38/templates")).response.status, 404);
    failing = false;
    assert.equal((await fetch("/v2.38/templates")).response.status, 308);
  } finally {
    error.mock.restore();
  }
});

test("a chain is followed for three hops; a longer one and a loop are not", async () => {
  const { fetch } = serve();
  const three = await fetch("/v2.38/chain/c");
  assert.equal(three.response.status, 308);
  assert.equal(location(three.response), "/beta-docs/v2.38/admin/templates");
  assert.equal((await fetch("/v2.38/chain/a")).response.status, 404);
  const loop = await fetch("/v2.38/loop/a");
  assert.equal(loop.response.status, 404);
  assert.equal(loop.response.headers.has("location"), false);
});

test("a chain with a temporary rule is temporary", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38")}/_redirects.json`]: artifact(
      rule("a", "b", false),
      rule("b", "admin/templates"),
    ),
  };
  const { response } = await serve({ objects }).fetch("/v2.38/a");
  assert.equal(response.status, 307);
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates");
});

test("a HEAD request redirects the same way a GET does", async () => {
  const { response } = await serve().fetch("/v2.38/templates", "HEAD");
  assert.equal(response.status, 308);
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates");
});

test("crafted paths never reach a rule or a host", async () => {
  const { fetch } = serve();
  for (const path of [
    "/v2.38/ai-coder/ai-bridge//evil.example",
    "/v2.38/ai-coder/ai-bridge/%2F%2Fevil.example",
    "/v2.38/ai-coder/ai-bridge/%5Cevil.example",
    "/v2.38/ai-coder/ai-bridge/user@evil.example",
    "/v2.38/ai-coder/ai-bridge/%2E%2E/%2E%2E/admin/templates",
    "/v2.38/ai-coder/ai-bridge/a%2Fb",
    "/v2.38/old-tutorials/%40main",
  ]) {
    const { response } = await fetch(path);
    assert.equal(response.headers.has("location"), false, path);
  }
});

test("an invalid rules object is ignored, never applied", async () => {
  const objects = {
    ...store,
    [`${prefix("2.38")}/_redirects.json`]: JSON.stringify({
      version: 1,
      rules: [{ source: "templates", destination: "https://evil.example/x", permanent: true }],
    }),
  };
  const error = mock.method(console, "error", () => {});
  try {
    const { response } = await serve({ objects }).fetch("/v2.38/templates");
    assert.equal(response.status, 404);
    assert.equal(response.headers.has("location"), false);
    assert.equal(error.mock.callCount() > 0, true);
  } finally {
    error.mock.restore();
  }
});

test("a rules object is read once per prefix, an absent one again after its TTL", async () => {
  const objects = { ...store };
  delete objects[`${prefix("2.38.1")}/_redirects.json`];
  let clock = 0;
  const { fetch, calls } = serve({ objects, now: () => clock });
  const reads = (id: string) =>
    calls.filter((key) => key === `${prefix(id)}/_redirects.json`).length;

  await fetch("/v2.38/templates");
  await fetch("/v2.38/ai-coder/ai-bridge");
  await fetch("/v2.38/nothing");
  assert.equal(reads("2.38"), 1);

  await fetch("/@v2.38.1/nothing");
  await fetch("/@v2.38.1/nothing-else");
  assert.equal(reads("2.38.1"), 1);
  clock += ABSENT_TTL_MS - 1;
  await fetch("/@v2.38.1/nothing");
  assert.equal(reads("2.38.1"), 1);
  objects[`${prefix("2.38.1")}/_redirects.json`] = artifact(rule("late", "admin/templates"));
  clock += 1;
  const late = await fetch("/@v2.38.1/late");
  assert.equal(reads("2.38.1"), 2);
  assert.equal(late.response.status, 308);
  assert.equal(location(late.response), "/beta-docs/@v2.38.1/admin/templates");
});

test("a present rules object is read again after its TTL, so a forced republish lands", async () => {
  const objects = { ...store };
  let clock = 0;
  const { fetch, calls } = serve({ objects, now: () => clock });
  const reads = () => calls.filter((key) => key === `${prefix("2.38")}/_redirects.json`).length;

  await fetch("/v2.38/nothing");
  objects[`${prefix("2.38")}/_redirects.json`] = artifact(rule("nothing", "admin/templates"));
  clock += PRESENT_TTL_MS - 1;
  assert.equal((await fetch("/v2.38/nothing")).response.status, 404);
  assert.equal(reads(), 1);
  clock += 1;
  const republished = await fetch("/v2.38/nothing");
  assert.equal(reads(), 2);
  assert.equal(republished.response.status, 308);
  assert.equal(location(republished.response), "/beta-docs/v2.38/admin/templates");
});

test("a request outside any version's miss path never reads the rules object", async () => {
  const { fetch, calls } = serve();
  assert.equal((await fetch("/v2.38/admin/templates")).response.status, 200);
  assert.equal(
    calls.some((key) => key.endsWith("/_redirects.json")),
    false,
  );
});

test("a destination fragment is kept after the query, and only the route is probed", async () => {
  const { fetch, calls } = serve();
  const { response } = await fetch("/v2.38/frag?x=1");
  assert.equal(response.status, 308);
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates?x=1#web-ides");
  assert.equal(
    calls.some((key) => key.includes("#")),
    false,
  );
  const plain = await fetch("/v2.38/frag");
  assert.equal(location(plain.response), "/beta-docs/v2.38/admin/templates#web-ides");
  const missing = await fetch("/v2.38/frag-missing");
  assert.equal(missing.response.status, 404);
  assert.equal(missing.response.headers.has("location"), false);
});

const TOO_LARGE = MAX_VERSION_REDIRECTS_BYTES + 1;

// The size @vercel/blob reports: Content-Length, 0 when it is missing, NaN when it is not a number.
function oversizedGetter(size: number, pulled: { bytes: number }): Getter {
  const working = storeGetter(store);
  return async (pathname) => {
    if (!pathname.endsWith(`${prefix("2.38")}/_redirects.json`)) return working(pathname);
    const chunk = new Uint8Array(64 * 1024);
    return {
      statusCode: 200,
      stream: new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (pulled.bytes >= 16 * TOO_LARGE) return controller.close();
            pulled.bytes += chunk.length;
            controller.enqueue(chunk);
          },
        },
        { highWaterMark: 0 },
      ),
      blob: { contentType: "application/json", etag: '"e"', size },
    };
  };
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const error = mock.method(console, "error", () => {});
  try {
    return await run();
  } finally {
    error.mock.restore();
  }
}

test("a rules object whose reported size is over the cap is never streamed", async () => {
  const pulled = { bytes: 0 };
  const { response } = await quietly(() =>
    serve({ get: oversizedGetter(16 * TOO_LARGE, pulled) }).fetch("/v2.38/templates"),
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.has("location"), false);
  assert.equal(pulled.bytes, 0);
});

test("a rules object reported as 0 or NaN bytes is cut off once it passes the cap", async () => {
  for (const size of [0, Number.NaN]) {
    const pulled = { bytes: 0 };
    const { response } = await quietly(() =>
      serve({ get: oversizedGetter(size, pulled) }).fetch("/v2.38/templates"),
    );
    assert.equal(response.status, 404, String(size));
    assert.equal(
      pulled.bytes < 2 * TOO_LARGE,
      true,
      `size ${size}: streamed ${pulled.bytes} bytes`,
    );
  }
});

test("a rules object reported at exactly the cap is read and applied", async () => {
  const body = artifact(...rules238).trimEnd();
  const padded = body + " ".repeat(MAX_VERSION_REDIRECTS_BYTES - body.length);
  const { response } = await serve({
    objects: { ...store, [`${prefix("2.38")}/_redirects.json`]: padded },
  }).fetch("/v2.38/templates");
  assert.equal(response.status, 308);
  assert.equal(location(response), "/beta-docs/v2.38/admin/templates");
});

test("an oversized rules object is logged with its archive prefix and reported size", async () => {
  const error = mock.method(console, "error", () => {});
  try {
    await serve({ get: oversizedGetter(16 * TOO_LARGE, { bytes: 0 }) }).fetch("/v2.38/templates");
    const logged = error.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
    assert.match(logged, new RegExp(`over the size cap.*/${prefix("2.38")}`));
    assert.match(logged, new RegExp(`${16 * TOO_LARGE}`));
  } finally {
    error.mock.restore();
  }
});

test("an oversized rules object is remembered as long as a valid one, not re-fetched every minute", async () => {
  const objects = { ...store };
  const calls: string[] = [];
  const oversized = oversizedGetter(16 * TOO_LARGE, { bytes: 0 });
  const get: Getter = async (pathname) => {
    calls.push(pathname);
    return oversized(pathname);
  };
  let clock = 0;
  const { fetch } = serve({ get, objects, now: () => clock });
  const reads = () => calls.filter((key) => key === `${prefix("2.38")}/_redirects.json`).length;

  await quietly(async () => {
    await fetch("/v2.38/nothing");
    clock += ABSENT_TTL_MS + 1;
    await fetch("/v2.38/nothing");
    assert.equal(reads(), 1);
    clock += PRESENT_TTL_MS;
    await fetch("/v2.38/nothing");
    assert.equal(reads(), 2);
  });
});

test("with an index, version rules and Markdown twin rules redirect to pages it lists", async () => {
  const { fetch } = serve({ indexed: true });
  const cases: Array<[string, number, string]> = [
    ["/v2.38/templates", 308, "/beta-docs/v2.38/admin/templates"],
    ["/v2.38/ai-coder/ai-bridge/clients", 308, "/beta-docs/v2.38/ai-coder/ai-gateway/clients"],
    ["/v2.38/old/anything", 307, "/beta-docs/v2.38"],
    ["/v2.38/contributing", 308, "https://github.com/coder/coder/blob/main/CONTRIBUTING.md"],
    ["/v2.38/templates.md", 308, "/beta-docs/v2.38/admin/templates.md"],
    ["/v2.38/old-tutorials/a/b.md", 308, "/beta-docs/v2.38/tutorials.md"],
    ["/mainline-old.md", 308, "/beta-docs/admin/templates.md"],
    ["/@main/templates.md", 308, "/beta-docs/@main/admin/main-only.md"],
  ];
  for (const [path, status, to] of cases) {
    const { response } = await fetch(path);
    assert.equal(response.status, status, path);
    assert.equal(location(response), to, path);
  }
  const followed = await fetch("/v2.38/admin/templates.md");
  assert.equal(followed.response.status, 200);
  assert.equal(followed.body, "2.38 templates twin");
});

test("with an index, a redirect whose target it does not list never probes the store for it", async () => {
  const { fetch, calls } = serve({ indexed: true });
  for (const path of [
    "/v2.38/legacy",
    "/v2.38/frag-missing",
    "/v2.38/legacy.md",
    "/v2.38/frag-missing.md",
    "/v2.38/networking/foo",
  ]) {
    const { response, body } = await fetch(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
    assert.equal(body, "2.38 not found", path);
  }
  const bookkeeping = /\/(_objects\.json|_redirects\.json|_not-found\/index\.html)$/;
  assert.deepEqual(
    calls.filter((key) => !bookkeeping.test(key)),
    [],
  );
  assert.equal(calls.filter((key) => key.endsWith("/_objects.json")).length, 1);
});
