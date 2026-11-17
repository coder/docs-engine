import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CANONICAL_LAYOUT,
  DEV_KEY,
  type Manifest,
  type ManifestReader,
  lineKey,
  oldFormsServed,
  parseManifestItems,
  tagKey,
} from "@coder/docs-manifest";
import realRules from "../redirects.json" with { type: "json" };
import { createArchiveHandler } from "./archive-handler.js";
import { type DocsRedirect, docsRedirects, redirectMatcher } from "./redirects.js";
import { versionedRedirectPath } from "./versioned-redirects.js";

const STORE = "https://abc123.private.blob.vercel-storage.com";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const prefix = (id: string) => `versions/${id}/${SHA}`;
const published = { sha: SHA, publishedAt: "2026-09-30T10:00:00Z" };

const items: Record<string, unknown> = {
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
};
const manifest = parseManifestItems(items);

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
  {
    source: "/docs/ides/web-ides",
    destination: "/docs/user-guides/workspace-access#other-web-ides",
    permanent: true,
  },
  { source: "/docs/old-home", destination: "/docs", permanent: true },
  { source: "/docs/chain-a", destination: "/docs/templates", permanent: true },
];

// Each version has the moved page; the tag still has the old one too.
const pages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/admin/templates/index.html`]: "2.37 templates",
  [`${prefix("2.37")}/beta-docs/user-guides/workspace-access/index.html`]: "2.37 access",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/templates/index.html`]: "2.38 templates",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/networking/port-forwarding/index.html`]: "2.38 pf",
  [`${prefix("2.38")}/beta-docs/_not-found/index.html`]: "2.38 not found",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/templates/index.html`]: "2.38.1 old templates",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/admin/templates/index.html`]: "2.38.1 templates",
  [`${prefix("main")}/beta-docs/@main/admin/templates/index.html`]: "main templates",
  [`${prefix("2.38")}/beta-docs/@2.38/user-guides/workspace-access/index.html`]: "2.38 access",
  [`${prefix("2.38")}/beta-docs/@2.38/install/server/cloud/aws-marketplace/index.html`]: "2.38 aws",
  [`${prefix("2.37")}/beta-docs/index.md`]: "2.37 home twin",
  [`${prefix("2.37")}/beta-docs/admin/templates.md`]: "2.37 templates twin",
  [`${prefix("2.37")}/beta-docs/user-guides/workspace-access.md`]: "2.37 access twin",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/templates.md`]: "2.38 templates twin",
  [`${prefix("2.38")}/beta-docs/@2.38/admin/networking/port-forwarding.md`]: "2.38 pf twin",
  [`${prefix("2.38.1")}/beta-docs/@2.38.1/templates.md`]: "2.38.1 old templates twin",
  [`${prefix("main")}/beta-docs/@main/admin/templates.md`]: "main templates twin",
};

type Getter = (pathname: string) => Promise<unknown>;

function storeGetter(store: Record<string, string>, calls: string[] = []): Getter {
  return async (pathname) => {
    calls.push(pathname);
    const body = store[pathname];
    if (body === undefined) return null;
    return {
      statusCode: 200,
      stream: new Blob([body]).stream(),
      blob: { contentType: "text/html; charset=utf-8", etag: '"e"', size: body.length },
    };
  };
}

async function fetchPath(
  path: string,
  options: { current?: Manifest; get?: Getter; method?: string; redirects?: DocsRedirect[] } = {},
) {
  const current = options.current ?? manifest;
  const reader: ManifestReader = {
    read: async () => ({ manifest: current, fetchedAt: Date.now() }),
  };
  const calls: string[] = [];
  const get = options.get ?? storeGetter(pages, calls);
  const serve = createArchiveHandler({
    getReader: () => reader,
    get: () => get as never,
    basePath: "/beta-docs",
    redirects: options.redirects ?? rules,
  });
  const response = await serve(
    new Request(`https://docs.example/beta-docs${path}`, { method: options.method ?? "GET" }),
  );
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
    assert.equal(response.status, 308, path);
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

test("a moved page's Markdown twin redirects to the new page's twin, in the same version", async () => {
  const cases: Array<[string, string]> = [
    ["/templates.md", "/beta-docs/admin/templates.md"],
    ["/templates.md?x=1", "/beta-docs/admin/templates.md?x=1"],
    ["/v2.38/templates.md", "/beta-docs/v2.38/admin/templates.md"],
    ["/@2.38/templates.md", "/beta-docs/v2.38/admin/templates.md"],
    ["/@main/templates.md", "/beta-docs/@main/admin/templates.md"],
    [
      "/v2.38/networking/port-forwarding.md",
      "/beta-docs/v2.38/admin/networking/port-forwarding.md",
    ],
    ["/ides/web-ides.md", "/beta-docs/user-guides/workspace-access.md"],
    ["/old-home.md", "/beta-docs/index.md"],
    ["/chain-a.md", "/beta-docs/admin/templates.md"],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), location, path);
    const followed = await fetchPath(location.slice("/beta-docs".length));
    assert.equal(followed.response.status, 200, location);
  }
});

test("a twin is served where the version still has it, and never redirected to a twin that is not there", async () => {
  const kept = await fetchPath("/@v2.38.1/templates.md");
  assert.equal(kept.response.status, 200);
  assert.equal(kept.body, "2.38.1 old templates twin");
  for (const path of [
    "/retired.md",
    "/contributing.md",
    "/v2.38/@main/old-cli.md",
    "/@main/networking/port-forwarding.md",
    "/v2.38/networking//evil.example.md",
    "/.md",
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
    assert.notEqual(response.status, 308, path);
    assert.equal(response.headers.has("location"), false, path);
  }
});

test("a HEAD request redirects the same way a GET does", async () => {
  const { response } = await fetchPath("/v2.38/templates", { method: "HEAD" });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/beta-docs/v2.38/admin/templates");
});

test("the query goes before a destination's fragment", async () => {
  const { response } = await fetchPath("/v2.38/ides/web-ides?utm_source=x");
  assert.equal(response.status, 308);
  assert.equal(
    response.headers.get("location"),
    "/beta-docs/v2.38/user-guides/workspace-access?utm_source=x#other-web-ides",
  );
  const plain = await fetchPath("/v2.38/ides/web-ides");
  assert.equal(
    plain.response.headers.get("location"),
    "/beta-docs/v2.38/user-guides/workspace-access#other-web-ides",
  );
});

test("a query holding \\ or // is carried as it came, not refused", async () => {
  const cases: Array<[string, string]> = [
    ["/v2.38/templates?x=\\y", "/beta-docs/v2.38/admin/templates?x=\\y"],
    [
      "/v2.38/templates?next=//evil.example",
      "/beta-docs/v2.38/admin/templates?next=//evil.example",
    ],
    [
      "/v2.38/ides/web-ides?x=\\y",
      "/beta-docs/v2.38/user-guides/workspace-access?x=\\y#other-web-ides",
    ],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), location, path);
  }
});

test("a store failure while probing for the new page is a miss, not an outage", async () => {
  const probeKey = `${prefix("2.38")}/beta-docs/@2.38/admin/templates/index.html`;
  const working = storeGetter(pages);
  const get: Getter = async (pathname) => {
    if (pathname === probeKey) throw new Error("store unavailable");
    return working(pathname);
  };
  const { response, body } = await fetchPath("/v2.38/templates", { get });
  assert.equal(response.status, 404);
  assert.equal(response.headers.has("location"), false);
  assert.equal(body, "2.38 not found");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("cdn-cache-control"), "no-store");
});

test("a rule's own status is kept under a prefix, as Next keeps it unprefixed", async () => {
  const cases: Array<[string, number, string]> = [
    ["/v2.38/install/cloud/ec2", 307, "/beta-docs/v2.38/install/server/cloud/aws-marketplace"],
    ["/v2.38/ides", 308, "/beta-docs/v2.38/user-guides/workspace-access"],
  ];
  for (const [path, status, location] of cases) {
    const { response } = await fetchPath(path, { redirects: realRules });
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get("location"), location, path);
  }
});

test("chained rules are followed to the final page, which is the only one probed", async () => {
  const { response, calls } = await fetchPath("/v2.37/v2/ides", { redirects: realRules });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/beta-docs/v2.37/user-guides/workspace-access");
  assert.deepEqual(
    calls.filter((key) => key.includes("/beta-docs/ides")),
    [],
  );
});

// Every entry republished under its canonical segment, so the old beta forms no longer serve.
const canonical = parseManifestItems(
  Object.fromEntries(
    Object.entries(items).map(([key, value]) => [
      key,
      typeof value === "object" && value !== null ? { ...value, layout: CANONICAL_LAYOUT } : value,
    ]),
  ),
);
const canonicalPages: Record<string, string> = {
  [`${prefix("2.37")}/beta-docs/admin/templates/index.html`]: "2.37 templates",
  [`${prefix("2.37")}/beta-docs/_not-found/index.html`]: "2.37 not found",
  [`${prefix("2.38")}/beta-docs/v2.38/admin/templates/index.html`]: "2.38 templates",
  [`${prefix("2.38")}/beta-docs/_not-found/index.html`]: "2.38 not found",
  [`${prefix("2.38.1")}/beta-docs/@v2.38.1/admin/templates/index.html`]: "2.38.1 templates",
  [`${prefix("main")}/beta-docs/@main/admin/templates/index.html`]: "main templates",
};

test("with the canonical layout, moved pages redirect within each version and old forms are a miss", async () => {
  assert.equal(oldFormsServed(canonical), false);
  const get = storeGetter(canonicalPages);
  const cases: Array<[string, string]> = [
    ["/v2.38/templates", "/beta-docs/v2.38/admin/templates"],
    ["/@v2.38.1/templates", "/beta-docs/@v2.38.1/admin/templates"],
    ["/@main/templates", "/beta-docs/@main/admin/templates"],
    ["/v2.37/templates", "/beta-docs/v2.37/admin/templates"],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path, { current: canonical, get });
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), location, path);
    const followed = await fetchPath(location.slice("/beta-docs".length), {
      current: canonical,
      get,
    });
    assert.equal(followed.response.status, 200, location);
  }
  const old = await fetchPath("/@2.38/templates", { current: canonical, get });
  assert.equal(old.response.status, 404);
  assert.equal(old.response.headers.has("location"), false);
});

test("/about, the classic alias of the docs home, lands on each version's docs root", async () => {
  const get = storeGetter({
    ...canonicalPages,
    [`${prefix("2.37")}/beta-docs/index.html`]: "2.37 home",
    [`${prefix("2.38")}/beta-docs/v2.38/index.html`]: "2.38 home",
    [`${prefix("main")}/beta-docs/@main/index.html`]: "main home",
  });
  const cases: Array<[string, string]> = [
    ["/v2.37/about", "/beta-docs/v2.37"],
    ["/v2.38/about/", "/beta-docs/v2.38"],
    ["/@main/about", "/beta-docs/@main"],
    ["/v2.38/about/architecture", "/beta-docs/v2.38"],
  ];
  for (const [path, location] of cases) {
    const { response } = await fetchPath(path, { current: canonical, get, redirects: realRules });
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get("location"), location, path);
    const followed = await fetchPath(location.slice("/beta-docs".length), {
      current: canonical,
      get,
    });
    assert.equal(followed.response.status, 200, location);
  }
});

// A rule with a default parameter pattern, which accepts encoded separators,
// so only the path checks stand between it and an unsafe target.
const loose = redirectMatcher(
  docsRedirects(
    [
      { source: "/docs/loose/:slug", destination: "/docs/admin/:slug", permanent: true },
      { source: "/docs/wild/:rest(.*)", destination: "/docs/admin/:rest", permanent: true },
    ],
    "/beta-docs",
  ),
);

test("the path checks, not the rule patterns, stop an unsafe rest", () => {
  assert.deepEqual(versionedRedirectPath(loose, "/beta-docs", "2.38", "/loose/page"), {
    location: "/beta-docs/v2.38/admin/page",
    status: 308,
  });
  const unsafe = [
    "/loose/a%2Fb",
    "/loose/%5Cevil.example",
    "/loose/%2E%2E",
    "/loose/\\evil.example",
    "/wild//evil.example",
  ];
  const redirected = unsafe
    .map((rest) => [rest, versionedRedirectPath(loose, "/beta-docs", "2.38", rest)])
    .filter(([, target]) => target !== null);
  assert.deepEqual(redirected, []);
});

test("a destination that leaves the docs is never applied, even with an empty base path", () => {
  for (const destination of [
    "https://evil.example/x",
    "//evil.example/x",
    "/@main/new-cli",
    "/v2.37/admin",
  ]) {
    const match = (path: string) =>
      path === "/old" ? { location: destination, status: 308 } : null;
    assert.equal(versionedRedirectPath(match, "", "2.38", "/old"), null, destination);
  }
  const toAdmin = (path: string) => (path === "/old" ? { location: "/admin", status: 308 } : null);
  assert.deepEqual(versionedRedirectPath(toAdmin, "", "2.38", "/old"), {
    location: "/v2.38/admin",
    status: 308,
  });
});

const real = redirectMatcher(docsRedirects(realRules, "/beta-docs"));

test("a rule that sends a page to the docs root lands on the version's root", () => {
  assert.deepEqual(versionedRedirectPath(real, "/beta-docs", "2.37", "/coder/anything"), {
    location: "/beta-docs/v2.37",
    status: 308,
  });
});

test("a chain is followed for at most three hops, and a loop is never followed", () => {
  const chain = (length: number) => (path: string) => {
    const step = Number(path.match(/^\/step(\d+)$/)?.[1]);
    return step < length ? { location: `/step${step + 1}`, status: 308 } : null;
  };
  assert.deepEqual(versionedRedirectPath(chain(3), "", "2.38", "/step0"), {
    location: "/v2.38/step3",
    status: 308,
  });
  assert.equal(versionedRedirectPath(chain(4), "", "2.38", "/step0"), null);
  const loop = (path: string) => ({ location: path === "/a" ? "/b" : "/a", status: 308 });
  assert.equal(versionedRedirectPath(loop, "", "2.38", "/a"), null);
});

test("a chain is temporary when any of its rules is", () => {
  const match = (path: string) =>
    ({ "/a": { location: "/b", status: 308 }, "/b": { location: "/c", status: 307 } })[path] ??
    null;
  assert.deepEqual(versionedRedirectPath(match, "", "2.38", "/a"), {
    location: "/v2.38/c",
    status: 307,
  });
});

test("a static rule still redirects a path no archive object can have, probing only its destination", async () => {
  const install = `${prefix("2.38")}/beta-docs/@2.38/install/index.html`;
  const calls: string[] = [];
  const get = storeGetter({ ...pages, [install]: "2.38 install" }, calls);
  const { response } = await fetchPath("/v2.38/install.sh", { get, redirects: realRules });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/beta-docs/v2.38/install");
  // The probe asks for the version's index first, which these fixtures do not have.
  assert.deepEqual(calls, [`${prefix("2.38")}/_objects.json`, install]);
});

test("a static rule that carries an impossible path along never reaches the store", async () => {
  const calls: string[] = [];
  const get = storeGetter(pages, calls);
  for (const path of ["/v2.38/coder-oss/wp-login.php", "/v2.38/coder-oss/.env"]) {
    const { response } = await fetchPath(path, { get, redirects: realRules });
    assert.equal(response.status, 404, path);
  }
  assert.deepEqual(calls, []);
});
