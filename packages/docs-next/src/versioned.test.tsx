import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import { docsSource, pageFile, renderInShell } from "../test/source.js";
import type { DocsSource } from "./types.js";
import { createVersionedDocs } from "./versioned.js";

const versions: DocVersion[] = [
  { id: "2.20", label: "2.20", ref: "v2.20.1", latest: true },
  { id: "2.19", label: "2.19", ref: "v2.19.4" },
];

// One real loader per version, each with its own base URL the way the apps
// build them.
const sources: Record<string, DocsSource> = {
  "2.20": docsSource([
    pageFile("index.md"),
    pageFile("admin/index.md", { title: "Administration" }),
    pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
    pageFile("admin/licensing.md"),
    pageFile("guide.md", { title: "Guide", description: "Get started.", state: ["premium"] }),
  ]),
  "2.19": docsSource(
    [
      pageFile("index.md"),
      pageFile("admin/index.md", { title: "Administration" }),
      pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
      pageFile("guide.md", {
        title: "Guide",
        description: "Get started.",
        toc: [{ title: "Install", url: "#install", depth: 2 }],
        state: ["premium", "beta"],
      }),
      pageFile("install/releases/feature-stages.md"),
    ],
    "/v2.19",
  ),
};
const source = (id: string) => sources[id];

async function renderPage(slug: string[]) {
  const route = createVersionedDocs({ versions, source });
  const page = await route.Page({ params: Promise.resolve({ slug }) });
  const own = sources[slug[0] === "v2.19" ? "2.19" : "2.20"];
  assert.ok(own);
  return renderInShell(page, own);
}

test("createVersionedDocs returns the route module shape and is static by default", () => {
  const route = createVersionedDocs({ versions, source });
  assert.equal(typeof route.Page, "function");
  assert.equal(typeof route.generateStaticParams, "function");
  assert.equal(typeof route.generateMetadata, "function");
  assert.equal(route.dynamicParams, false);
});

test("generateStaticParams leaves mainline at the root and prefixes other versions", () => {
  const route = createVersionedDocs({ versions, source });
  const params = route.generateStaticParams().map((param) => param.slug.join("/"));
  assert.ok(params.includes("")); // mainline home, unprefixed
  assert.ok(params.includes("admin")); // mainline page, unprefixed
  assert.ok(params.includes("v2.19")); // tag home, prefixed
  assert.ok(params.includes("v2.19/guide")); // tag page, prefixed
});

test("a page's metadata links its markdown twin under the version's own prefix", async () => {
  const route = createVersionedDocs({ versions, source, assetBasePath: "/beta-docs" });
  const archived = await route.generateMetadata({
    params: Promise.resolve({ slug: ["v2.19", "guide"] }),
  });
  assert.equal(archived.alternates?.types?.["text/markdown"], "/beta-docs/v2.19/guide.md");
  // The root-served version keeps the unprefixed URL its pages have.
  const latest = await route.generateMetadata({ params: Promise.resolve({ slug: ["guide"] }) });
  assert.equal(latest.alternates?.types?.["text/markdown"], "/beta-docs/guide.md");
});

test("a versioned page renders its own version's title, description, TOC and body", async () => {
  const root = await renderPage(["v2.19", "guide"]);
  const article = root.querySelector("#nd-page");
  assert.ok(article, "the page renders as Fumadocs' docs page");
  assert.equal(article.querySelector("h1")?.textContent, "Guide");
  assert.match(article.textContent ?? "", /Get started\./);
  assert.deepEqual(
    [...article.querySelectorAll("[data-inline-toc] a")].map((a) => a.getAttribute("href")),
    ["#install"],
    "the 2.19 page's TOC, which the 2.20 page does not have",
  );
  assert.equal(article.querySelector("[data-toc-popover]"), null);
  assert.equal(article.querySelector(".prose p")?.textContent, "page content");
});

test("editLink: false leaves a synced versioned page without its Edit on GitHub link", async () => {
  const synced = docsSource([
    pageFile("guide.md", {
      title: "Guide",
      source_url: "https://github.com/coder/coder/blob/main/docs/guide.md",
      source_path: "docs/guide.md",
    }),
  ]);
  const editLinks = async (editLink?: boolean) => {
    const route = createVersionedDocs({ versions, source: () => synced, editLink });
    const page = await route.Page({ params: Promise.resolve({ slug: ["guide"] }) });
    return [...renderInShell(page, synced).querySelectorAll("a")].filter((a) =>
      a.textContent?.includes("Edit on GitHub"),
    ).length;
  };
  assert.equal(await editLinks(), 1);
  assert.equal(await editLinks(false), 0);
});

test("server mode enables dynamicParams for on-demand refs", () => {
  const route = createVersionedDocs({ versions, source, mode: "server" });
  assert.equal(route.dynamicParams, true);
});

test("a page's metadata carries the card an image endpoint turns on", async () => {
  const route = createVersionedDocs({
    versions,
    source,
    assetBasePath: "/beta-docs",
    openGraph: {
      imageEndpoint: "https://example.test/og",
      siteUrl: "https://example.test/beta-docs",
    },
  });
  const metadata = await route.generateMetadata({
    params: Promise.resolve({ slug: ["v2.19", "admin", "users"] }),
  });
  const image = metadata.openGraph?.images;
  assert.equal(
    (image as { url: string }[])[0]?.url,
    "https://example.test/og?title=Users&description=Manage+users.&badge=Administration+%3E+Users&header=Coder+Docs",
  );
  // The public URL keeps the version prefix and the export's trailing slash;
  // the base path arrives through the site URL, not `assetBasePath`.
  assert.equal(metadata.openGraph?.url, "https://example.test/beta-docs/v2.19/admin/users/");
  assert.equal((metadata.twitter as { card: string } | undefined)?.card, "summary_large_image");
});

test("a page carries no card tags when no image endpoint is configured", async () => {
  const route = createVersionedDocs({ versions, source });
  const metadata = await route.generateMetadata({
    params: Promise.resolve({ slug: ["admin", "users"] }),
  });
  assert.ok(!("openGraph" in metadata), "expected no openGraph key");
  assert.ok(!("twitter" in metadata), "expected no twitter key");
});

async function titlePills(slug: string[]) {
  const pills = (await renderPage(slug)).querySelector("h1")?.nextElementSibling;
  assert.equal(pills?.getAttribute("data-state-pills"), "title");
  return pills;
}

test("a versioned page links its state pills inside its own version, to pages that version holds", async () => {
  const archived = await titlePills(["v2.19", "guide"]);
  const beta = archived?.querySelector('[data-state="beta"]');
  assert.equal(beta?.tagName, "A");
  assert.equal(beta?.getAttribute("href"), "/v2.19/install/releases/feature-stages");
  const premium = archived?.querySelector('[data-state="premium"]');
  assert.equal(premium?.tagName, "SPAN", "v2.19 holds no licensing page");

  const latest = await titlePills(["guide"]);
  const latestPremium = latest?.querySelector('[data-state="premium"]');
  assert.equal(latestPremium?.tagName, "A");
  assert.equal(latestPremium?.getAttribute("href"), "/admin/licensing");
  assert.equal(latest?.querySelector('[data-state="beta"]'), null);
});

test("a versioned page's footer names and describes its neighbours from its own version's full tree", async () => {
  // Same regression as the unversioned route: dropping `neighbours=` here
  // falls back to Fumadocs' client path over the slim tree, losing
  // descriptions.
  const withNeighbours = docsSource([
    pageFile("admin/licensing.md", { title: "Licensing", description: "Manage your license." }),
    pageFile("admin/tokens.md", { title: "Tokens" }),
    pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
  ]);
  const route = createVersionedDocs({ versions, source: () => withNeighbours });
  const page = await route.Page({ params: Promise.resolve({ slug: ["admin", "tokens"] }) });
  const root = renderInShell(page, withNeighbours);
  const footer = root.querySelector("#nd-page > footer");
  assert.ok(footer, "the article ends in its footer");
  const previous = footer.querySelector('a[href="/admin/licensing"]');
  const next = footer.querySelector('a[href="/admin/users"]');
  assert.equal(previous?.textContent?.includes("Manage your license."), true);
  assert.equal(next?.textContent?.includes("Manage users."), true);
});

test("a page's seo_title is its whole document and card title, while its H1 keeps the page title", async () => {
  const seoTitle = "Install code-server: OS Instructions for VS Code | code-server Docs";
  const own = docsSource([
    pageFile("index.md", { title: "Home" }),
    pageFile("code-server/install.md", { title: "Install", seo_title: seoTitle }),
  ]);
  const route = createVersionedDocs({
    versions: [{ id: "2.20", label: "2.20", ref: "v2.20.1", latest: true }],
    source: () => own,
    openGraph: { imageEndpoint: "https://example.test/og" },
  });
  const params = { params: Promise.resolve({ slug: ["code-server", "install"] }) };
  const metadata = await route.generateMetadata(params);
  assert.deepEqual(metadata.title, { absolute: seoTitle });
  assert.equal(metadata.openGraph?.title, seoTitle);
  assert.equal((metadata.twitter as { title?: string } | undefined)?.title, seoTitle);
  const root = renderInShell(await route.Page(params), own);
  assert.equal(root.querySelector("h1")?.textContent, "Install");

  const home = await route.generateMetadata({ params: Promise.resolve({ slug: [] }) });
  assert.equal(home.title, "Home");
  assert.equal(home.openGraph?.title, "Home");
});

test("the feedback option gets the resolved version's id and the page's slug, and ends the article", async () => {
  const seen: string[] = [];
  const route = createVersionedDocs({
    versions,
    source,
    feedback: ({ slug, version }) => {
      seen.push(`${version.id}:${slug.join("/")}`);
      return <p id="fb">row</p>;
    },
  });
  for (const [slug, own] of [
    [["guide"], "2.20"],
    [["v2.19", "guide"], "2.19"],
  ] as const) {
    const page = await route.Page({ params: Promise.resolve({ slug: [...slug] }) });
    const root = renderInShell(page, sources[own]);
    assert.equal(
      root.querySelector("#nd-page")?.lastElementChild?.hasAttribute("data-feedback-slot"),
      true,
    );
  }
  assert.deepEqual(seen, ["2.20:guide", "2.19:guide"]);
});

test("without the feedback option a versioned page has no feedback slot", async () => {
  const root = await renderPage(["guide"]);
  assert.equal(root.querySelector("[data-feedback-slot]"), null);
});
