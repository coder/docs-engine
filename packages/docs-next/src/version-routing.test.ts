import assert from "node:assert/strict";
import test from "node:test";
import type { DocVersion } from "@coder/docs-config";
import {
  normalizeBasePath,
  pageHref,
  resolveSlug,
  switchHref,
  versionBaseUrl,
  versionHref,
  versionPrefix,
  versionStaticParams,
  versionSwitcherOptions,
} from "./version-routing.js";

const versions: DocVersion[] = [
  { id: "next", label: "Main", ref: "main", channel: "development", hidden: true },
  { id: "2.20", label: "2.20", ref: "v2.20.1", channel: "mainline", latest: true },
  { id: "2.19", label: "2.19", ref: "v2.19.4", channel: "stable" },
  { id: "nick/preview", label: "nick/preview", ref: "nick/preview" },
];

const mainline = versions[1] as DocVersion;
const tag = versions[2] as DocVersion;
const branch = versions[3] as DocVersion;

test("versionPrefix: mainline has no prefix, others use @id with slashes preserved", () => {
  assert.deepEqual(versionPrefix(mainline), []);
  assert.deepEqual(versionPrefix(branch), ["@nick", "preview"]);
});

const released: DocVersion[] = [
  { id: "2.20", label: "v2.20", ref: "release/2.20", latest: true },
  { id: "2.19", label: "v2.19", ref: "release/2.19" },
  { id: "2.19.4", label: "v2.19.4", ref: "v2.19.4" },
  { id: "main", label: "main", ref: "main" },
];

test("versionPrefix: v<id> for a line, @v<id> for a tag, @main for main", () => {
  assert.deepEqual(
    released.map((version) => versionPrefix(version)),
    [[], ["v2.19"], ["@v2.19.4"], ["@main"]],
  );
  const [, , tagged] = released;
  assert.equal(tagged && versionHref(tagged, ["admin"], "/beta-docs"), "/beta-docs/@v2.19.4/admin");
});

test("resolveSlug: each canonical prefix resolves, and the old @<id> forms do not", () => {
  const [root, line, tagged, dev] = released as [DocVersion, DocVersion, DocVersion, DocVersion];
  assert.deepEqual(resolveSlug(released, ["v2.19", "admin"]), { version: line, slug: ["admin"] });
  assert.deepEqual(resolveSlug(released, ["@v2.19.4"]), { version: tagged, slug: [] });
  assert.deepEqual(resolveSlug(released, ["%40v2.19.4", "x"]), { version: tagged, slug: ["x"] });
  assert.deepEqual(resolveSlug(released, ["@main", "x"]), { version: dev, slug: ["x"] });
  assert.deepEqual(resolveSlug(released, ["admin"]), { version: root, slug: ["admin"] });
  for (const first of ["@2.19", "@2.19.4", "v2.20", "@2.20", "v9.99", "@v2.19"]) {
    assert.equal(resolveSlug(released, [first, "x"]), undefined, first);
  }
});

test("versionHref and versionBaseUrl build root-absolute paths", () => {
  assert.equal(versionHref(mainline, ["admin", "x"]), "/admin/x");
  assert.equal(versionHref(tag, ["admin", "x"]), "/v2.19/admin/x");
  assert.equal(versionHref(branch), "/@nick/preview");
  assert.equal(versionBaseUrl(tag), "/v2.19");
  assert.equal(versionBaseUrl(mainline), "/");
});

test("resolveSlug: no prefix resolves to mainline, keeping the whole slug", () => {
  assert.deepEqual(resolveSlug(versions, ["admin", "x"]), {
    version: mainline,
    slug: ["admin", "x"],
  });
  assert.deepEqual(resolveSlug(versions, []), { version: mainline, slug: [] });
});

test("resolveSlug: @tag and multi-segment @branch resolve, stripping the prefix", () => {
  assert.deepEqual(resolveSlug(versions, ["v2.19", "admin", "x"]), {
    version: tag,
    slug: ["admin", "x"],
  });
  assert.deepEqual(resolveSlug(versions, ["@nick", "preview", "guide"]), {
    version: branch,
    slug: ["guide"],
  });
});

test("resolveSlug: percent-encoded segments resolve (Next encodes prerendered params)", () => {
  // During static generation Next passes params URL-encoded: "@nick" arrives
  // as "%40nick". Without decoding, every prerendered non-mainline page 404s.
  assert.deepEqual(resolveSlug(versions, ["%40nick", "preview", "guide"]), {
    version: branch,
    slug: ["guide"],
  });
  // A malformed sequence is left as-is rather than throwing.
  assert.deepEqual(resolveSlug(versions, ["%E0%"]), { version: mainline, slug: ["%E0%"] });
});

test("resolveSlug: an encoded slash cannot smuggle a path separator into matching", () => {
  // "@nick%2Fpreview" decodes to "@nick/preview"; decoding it would alias the
  // branch at a second URL in server mode, so the segment stays raw and
  // matches no version.
  assert.equal(resolveSlug(versions, ["@nick%2Fpreview", "guide"]), undefined);
  // A page segment with an encoded slash likewise stays one raw segment.
  assert.deepEqual(resolveSlug(versions, ["admin%2Fx"]), {
    version: mainline,
    slug: ["admin%2Fx"],
  });
});

test("resolveSlug: an unknown version or an @-aliased mainline is unresolved", () => {
  assert.equal(resolveSlug(versions, ["@9.99", "x"]), undefined);
  assert.equal(resolveSlug(versions, ["@2.20"]), undefined);
  assert.equal(resolveSlug(versions, ["v2.20"]), undefined);
});

const mainlineAdminSlugs = (version: DocVersion): string[][] =>
  version.id === "2.20" ? [[], ["admin"]] : [[], ["guide"]];

test("versionStaticParams prefixes each version's page slugs", () => {
  const params = versionStaticParams(versions, mainlineAdminSlugs).map((p) => p.slug.join("/"));
  assert.ok(params.includes("")); // mainline home, unprefixed
  assert.ok(params.includes("admin")); // mainline page, unprefixed
  assert.ok(params.includes("v2.19/guide")); // tag, prefixed
  assert.ok(params.includes("@nick/preview/guide")); // branch, prefixed across segments
});

const overlappingSlugs = (version: DocVersion): string[][] =>
  version.id === "nick" ? [["my-branch", "guide"]] : [["guide"]];

test("versionStaticParams rejects colliding routes from overlapping version ids", () => {
  const overlapping: DocVersion[] = [
    { id: "2.20", label: "2.20", ref: "v2.20.1", latest: true },
    { id: "nick", label: "nick", ref: "nick" },
    { id: "nick/my-branch", label: "nick/my-branch", ref: "nick/my-branch" },
  ];
  // "nick" page my-branch/guide and "nick/my-branch" page guide both emit
  // /@nick/my-branch/guide; longest-first matching would serve only one.
  assert.throws(
    () => versionStaticParams(overlapping, overlappingSlugs),
    /@nick\/my-branch\/guide/,
  );
});

test("switchHref keeps the same slug when the target has it, else the home", () => {
  assert.equal(
    switchHref(tag, ["admin"], () => true),
    "/v2.19/admin",
  );
  assert.equal(
    switchHref(tag, ["admin"], () => false),
    "/v2.19",
  );
  assert.equal(
    switchHref(tag, [], () => true),
    "/v2.19",
  );
});

test("versionHref, switchHref default basePath to unprefixed root-absolute hrefs", () => {
  assert.equal(versionHref(mainline, ["admin"]), "/admin");
  assert.equal(
    switchHref(tag, ["admin"], () => true),
    "/v2.19/admin",
  );
});

test("versionHref, switchHref, versionSwitcherOptions prefix hrefs with basePath", () => {
  assert.equal(versionHref(mainline, ["admin"], "/embed"), "/embed/admin");
  assert.equal(versionHref(tag, ["admin"], "/embed"), "/embed/v2.19/admin");
  assert.equal(
    switchHref(tag, ["admin"], () => true, "/embed"),
    "/embed/v2.19/admin",
  );
  assert.equal(
    switchHref(tag, ["admin"], () => false, "/embed"),
    "/embed/v2.19",
  );
  const options = versionSwitcherOptions(versions, "2.20", ["admin"], () => true, "/embed");
  assert.equal(options.find((o) => o.id === "2.20")?.href, "/embed/admin");
  assert.equal(options.find((o) => o.id === "2.19")?.href, "/embed/v2.19/admin");
});

test('normalizeBasePath: empty and undefined collapse to ""', () => {
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath(undefined), "");
});

test("normalizeBasePath: strips one trailing slash", () => {
  assert.equal(normalizeBasePath("/docs"), "/docs");
  assert.equal(normalizeBasePath("/docs/"), "/docs");
});

test('normalizeBasePath: throws on a value that doesn\'t start with "/"', () => {
  assert.throws(() => normalizeBasePath("docs"), /basePath must be empty or start with "\/"/);
});

test('normalizeBasePath: throws on "//", "?", or "#"', () => {
  assert.throws(() => normalizeBasePath("/docs//admin"));
  assert.throws(() => normalizeBasePath("/docs?x=1"));
  assert.throws(() => normalizeBasePath("/docs#frag"));
});

test("versionHref normalizes a trailing-slash basePath with no double slash", () => {
  assert.equal(versionHref(mainline, ["admin", "x"], "/docs/"), "/docs/admin/x");
  assert.ok(!versionHref(mainline, ["admin", "x"], "/docs/").includes("//"));
});

test("versionSwitcherOptions excludes hidden versions and flags the current one", () => {
  const options = versionSwitcherOptions(
    versions,
    "2.20",
    ["admin"],
    (version) => version.id !== "nick/preview",
  );
  assert.deepEqual(
    options.map((o) => o.id),
    ["2.20", "2.19", "nick/preview"],
  );
  assert.equal(options.find((o) => o.current)?.id, "2.20");
  assert.equal(options.find((o) => o.id === "2.20")?.channel, "mainline");
  assert.equal(options.find((o) => o.id === "2.19")?.href, "/v2.19/admin");
  assert.equal(options.find((o) => o.id === "nick/preview")?.href, "/@nick/preview");
});

test("pageHref joins the base and the page URL with the trailing slash the exports serve", () => {
  assert.equal(pageHref("", "/install"), "/install/");
  assert.equal(pageHref("/beta-docs", "/install/"), "/beta-docs/install/");
  assert.equal(pageHref("https://coder.com/docs", "/"), "https://coder.com/docs/");
});

test("pageHref drops the trailing slash for a host built with trailingSlash: false", () => {
  assert.equal(pageHref("", "/install", false), "/install");
  assert.equal(pageHref("/beta-docs", "/install/", false), "/beta-docs/install");
  assert.equal(pageHref("https://coder.com/docs", "/", false), "https://coder.com/docs");
  assert.equal(pageHref("", "/", false), "/");
});

test("versionHref names a version's home under a base path without a trailing slash", () => {
  assert.equal(versionHref(mainline, [], "/docs"), "/docs");
  assert.equal(versionHref(mainline, []), "/");
});
