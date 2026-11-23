import assert from "node:assert/strict";
import test from "node:test";
import {
  type BadgeSource,
  OPEN_GRAPH_TEXT_LIMIT,
  openGraphImageUrl,
  openGraphMetadata,
  sectionBadge,
} from "./open-graph.js";

const ENDPOINT = "https://coder.com/api/dynamic-og";

// A stand-in for a Fumadocs source: the pages of one small tree, keyed by
// slug. `admin/settings` deliberately has no `settings` page of its own, so
// the badge tests cover a folder without an index page.
const titles: Record<string, string> = {
  "": "Coder documentation",
  admin: "Administration",
  "admin/users": "Users",
  "admin/settings/email": "Email",
};

const source: BadgeSource = {
  getPage: (slugs) => {
    const title = titles[slugs.join("/")];
    return title ? { data: { title } } : undefined;
  },
};

test("openGraphImageUrl encodes every part it is given", () => {
  const url = openGraphImageUrl(ENDPOINT, {
    title: "Users & groups",
    description: "Learn about authentication, RBAC, and SSO.",
    badge: "Administration > Users",
  });
  const expected = `${ENDPOINT}?title=Users+%26+groups&description=Learn+about+authentication%2C+RBAC%2C+and+SSO.&badge=Administration+%3E+Users&header=Coder+Docs`;
  assert.equal(url, expected);
});

test("openGraphImageUrl omits the parts the page has no value for", () => {
  assert.equal(
    openGraphImageUrl(ENDPOINT, { title: "Users" }),
    `${ENDPOINT}?title=Users&header=Coder+Docs`,
  );
});

test("openGraphImageUrl defaults the header and lets a site override it", () => {
  const url = openGraphImageUrl(ENDPOINT, { title: "Users", header: "Coder Docs (beta)" });
  assert.match(url, /&header=Coder\+Docs\+%28beta%29$/);
});

test("openGraphImageUrl clamps a long description to a word boundary", () => {
  const description = `${"word ".repeat(80)}tail`;
  const url = new URL(openGraphImageUrl(ENDPOINT, { title: "Users", description }));
  const clamped = url.searchParams.get("description") ?? "";
  assert.ok(clamped.length <= OPEN_GRAPH_TEXT_LIMIT, "expected the description to be clamped");
  assert.ok(clamped.endsWith("word…"), `expected a word boundary, got ${clamped}`);
  // The generator draws only so much text, and an og:image URL a crawler
  // considers too long is dropped outright.
  assert.ok(url.toString().length < 2048, "expected a URL short enough for a crawler");
});

test("openGraphImageUrl keeps a query string the endpoint already carries", () => {
  const url = new URL(openGraphImageUrl(`${ENDPOINT}?style=docs`, { title: "Users" }));
  assert.equal(url.pathname, "/api/dynamic-og");
  assert.equal(url.searchParams.get("title"), "Users");
});

test("sectionBadge joins the titles along the page's slug, itself included", () => {
  assert.equal(sectionBadge(source, ["admin", "users"]), "Administration > Users");
});

test("sectionBadge skips a segment whose own page is missing", () => {
  assert.equal(sectionBadge(source, ["admin", "settings", "email"]), "Administration > Email");
});

test("sectionBadge leaves the root page without a badge", () => {
  assert.equal(sectionBadge(source, []), undefined);
});

test("sectionBadge prefers a segment's nav_title over its title, and strips a code title's backticks", () => {
  const cliSource: BadgeSource = {
    getPage: (slugs) => {
      const data: Record<string, { title?: string; nav_title?: unknown }> = {
        "reference/cli/oauth2-provider/dcr": {
          title: "`coder oauth2-provider dcr`",
          nav_title: "`dcr`",
        },
        "reference/cli/oauth2-provider/dcr/disable": {
          title: "`coder oauth2-provider dcr disable`",
          nav_title: "`disable`",
        },
      };
      const entry = data[slugs.join("/")];
      return entry ? { data: entry } : undefined;
    },
  };
  assert.equal(
    sectionBadge(cliSource, ["reference", "cli", "oauth2-provider", "dcr", "disable"]),
    "dcr > disable",
  );
});

test("openGraphMetadata builds the card the generator renders", () => {
  const metadata = openGraphMetadata(
    { imageEndpoint: ENDPOINT, siteUrl: "https://coder.com/beta-docs" },
    {
      title: "Users",
      description: "Learn about authentication.",
      badge: "Administration > Users",
      segments: ["admin", "users"],
    },
  );
  const image = `${ENDPOINT}?title=Users&description=Learn+about+authentication.&badge=Administration+%3E+Users&header=Coder+Docs`;
  assert.deepEqual(metadata.openGraph, {
    type: "article",
    title: "Users",
    description: "Learn about authentication.",
    siteName: "Coder Docs",
    url: "https://coder.com/beta-docs/admin/users/",
    images: [{ url: image, width: 800, height: 400, alt: "Users" }],
  });
  assert.deepEqual(metadata.twitter, {
    card: "summary_large_image",
    site: "@coderhq",
    title: "Users",
    description: "Learn about authentication.",
    images: [{ url: image, alt: "Users" }],
  });
});

test("openGraphMetadata names the site root with a single trailing slash", () => {
  const metadata = openGraphMetadata(
    { imageEndpoint: ENDPOINT, siteUrl: "https://coder.com/beta-docs" },
    { title: "Coder documentation", segments: [] },
  );
  assert.equal(metadata.openGraph?.url, "https://coder.com/beta-docs/");
});

test("openGraphMetadata keeps a version prefix in the page's url", () => {
  const metadata = openGraphMetadata(
    { imageEndpoint: ENDPOINT, siteUrl: "https://coder.com/beta-docs" },
    { title: "Users", segments: ["v2.19", "admin", "users"] },
  );
  assert.equal(metadata.openGraph?.url, "https://coder.com/beta-docs/v2.19/admin/users/");
});

test("openGraphMetadata omits the url when no site url is configured", () => {
  const metadata = openGraphMetadata(
    { imageEndpoint: ENDPOINT },
    {
      title: "Users",
      segments: ["admin", "users"],
    },
  );
  assert.equal(metadata.openGraph?.url, undefined);
  // The image is still absolute: a crawler fetches it with no document to
  // resolve it against.
  const twitterImages = metadata.twitter?.images as [{ url: string }] | undefined;
  assert.ok(twitterImages);
  const [twitterImage] = twitterImages;
  assert.match(twitterImage.url, /^https:\/\//);
});

test("openGraphMetadata emits nothing for an untitled page", () => {
  // The generator requires a title, and Fumadocs leaves it optional.
  const metadata = openGraphMetadata({ imageEndpoint: ENDPOINT }, { segments: ["admin"] });
  assert.deepEqual(metadata, {});
});

test("openGraphMetadata emits nothing at all without an endpoint", () => {
  assert.deepEqual(openGraphMetadata(undefined, { title: "Users", segments: ["admin"] }), {});
});

test("openGraphMetadata titles the card tags with seoTitle and leaves the image on the page title", () => {
  const metadata = openGraphMetadata(
    { imageEndpoint: ENDPOINT },
    { title: "Install", seoTitle: "Install code-server | code-server Docs" },
  );
  assert.equal(metadata.openGraph?.title, "Install code-server | code-server Docs");
  assert.equal(
    (metadata.twitter as { title?: string } | undefined)?.title,
    "Install code-server | code-server Docs",
  );
  const images = metadata.openGraph?.images as { url: string; alt: string }[];
  assert.equal(new URL(images[0]?.url ?? "").searchParams.get("title"), "Install");
  assert.equal(images[0]?.alt, "Install");
});
