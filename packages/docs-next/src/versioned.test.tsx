import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { DocsArticle } from "./article.js";
import type { DocsSource } from "./types.js";
import { createVersionedDocs } from "./versioned.js";

const versions: DocVersion[] = [
  { id: "2.20", label: "2.20", ref: "v2.20.1", latest: true },
  { id: "2.19", label: "2.19", ref: "v2.19.4" },
];

// Minimal Fumadocs loader stand-ins: only the members the factory touches
// (`generateParams`, `getPage`, `pageTree`), cast to `DocsSource`. The factory
// is not run against a real Next runtime, so `Page`/`generateMetadata` are only
// asserted to exist.
function mockSource(params: { slug: string[] }[]): DocsSource {
  return {
    getPage: () => undefined,
    generateParams: () => params,
    pageTree: { name: "", children: [] },
  } as unknown as DocsSource;
}

const sources: Record<string, DocsSource> = {
  "2.20": mockSource([{ slug: [] }, { slug: ["admin"] }]),
  "2.19": mockSource([{ slug: [] }, { slug: ["guide"] }]),
};

test("createVersionedDocs returns the route module shape and is static by default", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id] });
  assert.equal(typeof route.Page, "function");
  assert.equal(typeof route.generateStaticParams, "function");
  assert.equal(typeof route.generateMetadata, "function");
  assert.equal(route.dynamicParams, false);
});

test("generateStaticParams leaves mainline at the root and prefixes other versions", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id] });
  const params = route.generateStaticParams().map((param) => param.slug.join("/"));
  assert.ok(params.includes("")); // mainline home, unprefixed
  assert.ok(params.includes("admin")); // mainline page, unprefixed
  assert.ok(params.includes("@2.19")); // tag home, prefixed
  assert.ok(params.includes("@2.19/guide")); // tag page, prefixed
});

test("a page's metadata links its markdown twin under the version's own prefix", async () => {
  const page = { slugs: ["guide"], data: { title: "Guide", description: "Get started." } };
  const withPage = (id: string) =>
    ({ ...sources[id], getPage: () => page }) as unknown as DocsSource;
  const route = createVersionedDocs({
    versions,
    source: withPage,
    assetBasePath: "/beta-docs",
  });
  const archived = await route.generateMetadata({
    params: Promise.resolve({ slug: ["@2.19", "guide"] }),
  });
  assert.equal(archived.alternates?.types?.["text/markdown"], "/beta-docs/@2.19/guide.md");
  // The root-served version keeps the unprefixed URL its pages have.
  const latest = await route.generateMetadata({ params: Promise.resolve({ slug: ["guide"] }) });
  assert.equal(latest.alternates?.types?.["text/markdown"], "/beta-docs/guide.md");
});

test("a versioned page renders through the same DocsArticle as an unversioned one", async () => {
  const page = {
    slugs: ["guide"],
    data: { title: "Guide", description: "Get started.", toc: [] },
  };
  const withPage = (id: string) =>
    ({ ...sources[id], getPage: () => page }) as unknown as DocsSource;
  const route = createVersionedDocs({ versions, source: withPage });
  const element = (await route.Page({ params: Promise.resolve({ slug: ["@2.19", "guide"] }) })) as {
    type: unknown;
    props: { page?: unknown };
  };
  assert.equal(element.type, DocsArticle);
  assert.equal(element.props.page, page.data);
});

test("server mode enables dynamicParams for on-demand refs", () => {
  const route = createVersionedDocs({ versions, source: (id) => sources[id], mode: "server" });
  assert.equal(route.dynamicParams, true);
});

// A two-page tree, so the card's badge has a parent title to read: the
// factory asks the version's own source for every slug prefix.
const tree: Record<string, { slugs: string[]; data: { title: string; description?: string } }> = {
  admin: { slugs: ["admin"], data: { title: "Administration" } },
  "admin/users": {
    slugs: ["admin", "users"],
    data: { title: "Users", description: "Manage users." },
  },
};

const treeSource = (id: string) =>
  ({
    ...sources[id],
    getPage: (slug: string[] = []) => tree[slug.join("/")],
  }) as unknown as DocsSource;

test("a page's metadata carries the card an image endpoint turns on", async () => {
  const route = createVersionedDocs({
    versions,
    source: treeSource,
    assetBasePath: "/beta-docs",
    openGraph: {
      imageEndpoint: "https://example.test/og",
      siteUrl: "https://example.test/beta-docs",
    },
  });
  const metadata = await route.generateMetadata({
    params: Promise.resolve({ slug: ["@2.19", "admin", "users"] }),
  });
  const image = metadata.openGraph?.images;
  assert.equal(
    (image as { url: string }[])[0]?.url,
    "https://example.test/og?title=Users&description=Manage+users.&badge=Administration+%3E+Users&header=Coder+Docs",
  );
  // The public URL keeps the version prefix and the export's trailing slash;
  // the base path arrives through the site URL, not `assetBasePath`.
  assert.equal(metadata.openGraph?.url, "https://example.test/beta-docs/@2.19/admin/users/");
  assert.equal((metadata.twitter as { card: string } | undefined)?.card, "summary_large_image");
});

test("a page carries no card tags when no image endpoint is configured", async () => {
  const route = createVersionedDocs({ versions, source: treeSource });
  const metadata = await route.generateMetadata({
    params: Promise.resolve({ slug: ["admin", "users"] }),
  });
  assert.ok(!("openGraph" in metadata), "expected no openGraph key");
  assert.ok(!("twitter" in metadata), "expected no twitter key");
});

test("a versioned page tells the article its version prefix and which routes the version holds", async () => {
  const page = { slugs: ["guide"], data: { title: "Guide", toc: [], state: ["beta"] } };
  const withPage = (id: string) =>
    ({
      ...sources[id],
      getPage: (slug?: string[]) => ((slug ?? []).join("/") === "guide" ? page : undefined),
    }) as unknown as DocsSource;
  const route = createVersionedDocs({ versions, source: withPage });
  const archived = (await route.Page({
    params: Promise.resolve({ slug: ["@2.19", "guide"] }),
  })) as {
    props: {
      versionBase?: string;
      hasRoute?: (route: string) => boolean;
      page?: { state?: unknown };
    };
  };
  assert.equal(archived.props.versionBase, "/@2.19");
  assert.deepEqual(archived.props.page?.state, ["beta"]);
  assert.equal(archived.props.hasRoute?.("guide"), true);
  assert.equal(archived.props.hasRoute?.("admin/licensing"), false);
  const latest = (await route.Page({ params: Promise.resolve({ slug: ["guide"] }) })) as {
    props: { versionBase?: string };
  };
  assert.equal(latest.props.versionBase, "/");
});
