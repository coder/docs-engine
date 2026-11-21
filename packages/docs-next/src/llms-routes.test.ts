import assert from "node:assert/strict";
import test from "node:test";
import { CODE_SERVER_PRODUCT, CODER_PRODUCT, type DocVersion } from "@coder/docs-config";
import { docsSource, pageFile } from "../test/source.js";
import {
  createLlmsRoutes,
  createVersionedLlmsRoutes,
  llmsSectionFor,
  sourceHasProduct,
} from "./llms-routes.js";
import type { DocsSource } from "./types.js";

// A real loader per version, over pages whose processed Markdown is `body`.
function sourceOf(
  baseUrl: string,
  pages: { slugs: string[]; title: string; description?: string; body: string }[],
): DocsSource {
  return docsSource(
    pages.map(({ slugs, title, description, body }) =>
      pageFile(slugs.length > 0 ? `${slugs.join("/")}.md` : "index.md", {
        title,
        description,
        getText: async () => body,
      }),
    ),
    baseUrl || "/",
  );
}

type FixturePage = { slugs: string[]; title: string; description?: string; body: string };

// A tuple, not `FixturePage[]`, so indexing it below stays exact under
// `noUncheckedIndexedAccess` instead of widening to `FixturePage | undefined`.
const fixturePages: [FixturePage, FixturePage, FixturePage] = [
  { slugs: [], title: "Home", body: "Welcome.\n" },
  { slugs: ["admin"], title: "Admin", description: "Administer it.", body: "Admin body.\n" },
  { slugs: ["admin", "users"], title: "Users", body: "Users body.\n" },
];

const params = <T>(value: T) => ({ params: Promise.resolve(value) });
const request = new Request("https://docs.example/llms.txt");

test("the markdown route emits one twin per page and serves it as markdown", async () => {
  const routes = createLlmsRoutes(sourceOf("", fixturePages));
  assert.deepEqual(
    routes.markdown.generateStaticParams().map((param) => param.slug?.join("/")),
    ["index.md", "admin.md", "admin/users.md"],
  );
  const response = await routes.markdown.GET(request, params({ slug: ["admin", "users.md"] }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await response.text(), "# Users\n\nUsers body.\n");
  const root = await routes.markdown.GET(request, params({ slug: ["index.md"] }));
  assert.equal(await root.text(), "# Home\n\nWelcome.\n");
});

test("a twin request for a page that does not exist is a 404, not a blank file", async () => {
  const routes = createLlmsRoutes(sourceOf("", fixturePages));
  const missing = await routes.markdown.GET(request, params({ slug: ["nope.md"] }));
  assert.equal(missing.status, 404);
  const notATwin = await routes.markdown.GET(request, params({ slug: ["admin"] }));
  assert.equal(notATwin.status, 404);
});

test("llms.txt lists every page and llms-full.txt inlines every body", async () => {
  const routes = createLlmsRoutes(sourceOf("", fixturePages), { basePath: "/embed" });
  const index = await routes.index.GET();
  assert.equal(index.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(index.headers.get("x-content-type-options"), "nosniff");
  const indexBody = await index.text();
  assert.match(indexBody, /^# Coder documentation$/m);
  assert.match(indexBody, /^## Pages$/m);
  assert.match(indexBody, /^- \[Home]\(\/embed\/\)$/m);
  assert.match(indexBody, /^- \[Admin]\(\/embed\/admin\/\): Administer it\.$/m);
  // The intro names the rule a reader follows to a page's twin.
  assert.match(indexBody, /\.md in place of the trailing slash/);

  const full = await routes.full.GET();
  const fullBody = await full.text();
  assert.match(fullBody, /^# Users \(\/embed\/admin\/users\/\)$/m);
  assert.match(fullBody, /^---$/m);
  // The body appears under the heading, and the twin's own H1 is not repeated.
  assert.match(fullBody, /# Admin \(\/embed\/admin\/\)\n\nAdmin body\./);
  assert.doesNotMatch(fullBody, /^# Admin$/m);
});

test("llms.txt and llms-full.txt list pages in URL order, whatever order the loader returns", async () => {
  const shuffled = [fixturePages[2], fixturePages[0], fixturePages[1]];
  const routes = createLlmsRoutes(sourceOf("", shuffled));
  const links = (await (await routes.index.GET()).text()).match(/^- \[[^\]]+]\([^)]+\)/gm);
  assert.deepEqual(links, ["- [Home](/)", "- [Admin](/admin/)", "- [Users](/admin/users/)"]);
  const headings = (await (await routes.full.GET()).text()).match(/^# .+$/gm);
  assert.deepEqual(headings, ["# Home (/)", "# Admin (/admin/)", "# Users (/admin/users/)"]);
});

const versions: DocVersion[] = [
  { id: "0.2", label: "v0.2", ref: "release/0.2", latest: true },
  { id: "0.1", label: "v0.1", ref: "release/0.1" },
  { id: "main", label: "main", ref: "main" },
];

test("the versioned routes serve every non-root version under its own prefix", () => {
  const sources: Record<string, DocsSource> = {
    "0.2": sourceOf("", fixturePages),
    "0.1": sourceOf("/v0.1", fixturePages),
    main: sourceOf("/@main", fixturePages),
  };
  const routes = createVersionedLlmsRoutes({ versions, source: (id) => sources[id] });
  // The root version keeps the unprefixed routes...
  assert.deepEqual(
    routes.markdown.generateStaticParams().map((param) => param.slug?.join("/")),
    ["index.md", "admin.md", "admin/users.md"],
  );
  // ...and does NOT appear under a version prefix at all when another version
  // can supply a path: the alias exists only to keep the prefixed routes from
  // generating nothing under `output: "export"`, and emitting it here would
  // publish a duplicate of the root files under a prefix whose page URLs 404.
  const versioned = routes.versionedMarkdown.generateStaticParams();
  assert.deepEqual([...new Set(versioned.map((param) => param.version))], ["v0.1", "@main"]);
  assert.deepEqual(
    versioned.filter((param) => param.version === "v0.2").map((param) => param.slug?.join("/")),
    [],
  );
  assert.deepEqual(
    versioned.filter((param) => param.version === "v0.1").map((param) => param.slug?.join("/")),
    ["index.md", "admin.md", "admin/users.md"],
  );
  assert.deepEqual(routes.versionedIndex.generateStaticParams(), [
    { version: "v0.1" },
    { version: "@main" },
  ]);
});

test("a build pass emits only the versions whose content it compiled", async () => {
  // Each `next build` pass holds the other versions' content aside, so their
  // collections compile empty: a version this pass did not compile must
  // contribute no index file, or the stitch would overlay the real one with an
  // empty pass's.
  const only01: Record<string, DocsSource> = {
    "0.2": sourceOf("", []),
    "0.1": sourceOf("/v0.1", fixturePages),
    main: sourceOf("/@main", []),
  };
  const routes = createVersionedLlmsRoutes({ versions, source: (id) => only01[id] });
  // 0.1 has pages, so it carries the route on its own and the root version's
  // alias is not emitted: nothing here duplicates the root files.
  assert.deepEqual(routes.versionedIndex.generateStaticParams(), [{ version: "v0.1" }]);
  assert.deepEqual(routes.versionedFull.generateStaticParams(), [{ version: "v0.1" }]);
  // The root routes have nothing to serve in this pass, and answer 404 rather
  // than an empty file; `latest` is stitched last, so its own pass is what
  // lands in out/.
  assert.equal((await routes.index.GET()).status, 404);
  assert.equal((await routes.full.GET()).status, 404);
  const rootTwin = await routes.markdown.GET(request, params({ slug: ["index.md"] }));
  assert.equal(rootTwin.status, 404);
  // `output: "export"` refuses a dynamic route that generates nothing, so the
  // root twin route still generates the one path a full build produces anyway.
  assert.deepEqual(routes.markdown.generateStaticParams(), [{ slug: ["index.md"] }]);
});

test("the latest pass falls back to the alias, the one path that route can emit", async () => {
  // The mirror of the case above: this pass compiled only the root version, so
  // every prefixed version's source is empty and the prefixed routes would
  // generate nothing, which `output: "export"` refuses. The alias is the
  // fallback, and it is safe because it belongs to `latest`, which is stitched
  // last. The stitch then drops the files it writes (`aliasPlainTextPaths` in
  // apps/docs/scripts/archive-layout-helpers.mjs), as the publisher's layout
  // already did, so neither export ends up serving them.
  const onlyRoot: Record<string, DocsSource> = {
    "0.2": sourceOf("", fixturePages),
    "0.1": sourceOf("/v0.1", []),
    main: sourceOf("/@main", []),
  };
  const routes = createVersionedLlmsRoutes({ versions, source: (id) => onlyRoot[id] });
  assert.deepEqual(routes.versionedIndex.generateStaticParams(), [{ version: "v0.2" }]);
  assert.deepEqual(routes.versionedFull.generateStaticParams(), [{ version: "v0.2" }]);
  assert.deepEqual(routes.versionedMarkdown.generateStaticParams(), [
    { version: "v0.2", slug: ["index.md"] },
  ]);
  // It resolves to the root scope, so the bytes it writes are the real ones.
  const aliased = await routes.versionedIndex.GET(request, params({ version: "v0.2" }));
  assert.equal(aliased.status, 200);
  assert.match(await aliased.text(), /^# Coder documentation \(v0\.2\)$/m);
});

test("a single-version build with no root version serves only its own prefix", () => {
  const single: DocVersion[] = [{ id: "0.1", label: "v0.1", ref: "release/0.1" }];
  const routes = createVersionedLlmsRoutes({
    versions: single,
    source: () => sourceOf("/v0.1", fixturePages),
    basePath: "/beta-docs",
  });
  // No root version at all: no alias, and the root twin route falls back to
  // the one filler path so the export has something to generate.
  assert.deepEqual(routes.versionedIndex.generateStaticParams(), [{ version: "v0.1" }]);
  assert.deepEqual(routes.markdown.generateStaticParams(), [{ slug: ["index.md"] }]);
});

test("the root version's alias segment serves the root version's own files", async () => {
  const routes = createVersionedLlmsRoutes({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("", fixturePages) : sourceOf(`/@${id}`, [])),
    basePath: "/beta-docs",
  });
  const index = await routes.versionedIndex.GET(request, params({ version: "v0.2" }));
  const body = await index.text();
  assert.match(body, /^# Coder documentation \(v0\.2\)$/m);
  assert.match(body, /^- \[Admin]\(\/beta-docs\/admin\/\): Administer it\.$/m);
  const twin = await routes.versionedMarkdown.GET(
    request,
    params({ version: "v0.2", slug: ["index.md"] }),
  );
  assert.equal(await twin.text(), "# Home\n\nWelcome.\n");
});

test("a versioned request resolves the percent-encoded prefix Next generates", async () => {
  const routes = createVersionedLlmsRoutes({
    versions,
    source: (id) => (id === "0.1" ? sourceOf("/v0.1", fixturePages) : sourceOf("", [])),
    basePath: "/beta-docs",
  });
  const twin = await routes.versionedMarkdown.GET(
    request,
    params({ version: "v0%2E1", slug: ["admin", "users.md"] }),
  );
  assert.equal(twin.status, 200);
  assert.equal(await twin.text(), "# Users\n\nUsers body.\n");
  const index = await routes.versionedIndex.GET(request, params({ version: "v0%2E1" }));
  const body = await index.text();
  assert.match(body, /^# Coder documentation \(v0\.1\)$/m);
  assert.match(body, /^- \[Users]\(\/beta-docs\/v0\.1\/admin\/users\/\)$/m);
  const unknown = await routes.versionedIndex.GET(request, params({ version: "@9.9" }));
  assert.equal(unknown.status, 404);
});

const productPages: FixturePage[] = [
  ...fixturePages,
  {
    slugs: ["code-server"],
    title: "code-server",
    description: "Run VS Code anywhere.",
    body: "Home of code-server.\n",
  },
  { slugs: ["code-server", "install"], title: "Install", body: "Install it.\n" },
];

const codeServerSection = llmsSectionFor(CODE_SERVER_PRODUCT);

test("a routed product's section is its route, label and description", () => {
  assert.deepEqual(codeServerSection, {
    slug: "code-server",
    title: "code-server documentation",
    description: "code-server runs VS Code on a remote server, accessible through the browser.",
  });
  assert.throws(() => llmsSectionFor(CODER_PRODUCT), /Coder has no route of its own/);
});

test("a source has a routed product when any page sits under its route", () => {
  assert.equal(sourceHasProduct(sourceOf("", productPages), CODE_SERVER_PRODUCT), true);
  const noRootPage = productPages.filter((page) => page.slugs.length !== 1);
  assert.equal(sourceHasProduct(sourceOf("", noRootPage), CODE_SERVER_PRODUCT), true);
  assert.equal(sourceHasProduct(sourceOf("", fixturePages), CODE_SERVER_PRODUCT), false);
  assert.equal(sourceHasProduct(sourceOf("", fixturePages), CODER_PRODUCT), false);
});

test("a section's pages leave the root files, which link to the section's own llms.txt", async () => {
  const routes = createVersionedLlmsRoutes({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("", productPages) : sourceOf(`/@${id}`, [])),
    basePath: "/docs",
    sections: [codeServerSection],
  });
  const index = await (await routes.index.GET()).text();
  const links = index.match(/^- \[[^\]]+]\([^)]+\)/gm);
  assert.deepEqual(links, [
    "- [Home](/docs/)",
    "- [Admin](/docs/admin/)",
    "- [Users](/docs/admin/users/)",
    "- [code-server documentation](/docs/code-server/llms.txt)",
  ]);
  assert.match(
    index,
    /\n## code-server documentation\n\n- \[code-server documentation]\(\/docs\/code-server\/llms\.txt\): code-server runs VS Code on a remote server, accessible through the browser\.\n$/,
  );
  const full = await (await routes.full.GET()).text();
  assert.doesNotMatch(full, /code-server/);
  assert.deepEqual(full.match(/^# .+$/gm), [
    "# Home (/docs/)",
    "# Admin (/docs/admin/)",
    "# Users (/docs/admin/users/)",
  ]);
  // The twins are the pages' own, wherever they are listed.
  assert.deepEqual(
    routes.markdown.generateStaticParams().map((param) => param.slug?.join("/")),
    ["index.md", "admin.md", "admin/users.md", "code-server.md", "code-server/install.md"],
  );
});

test("a section's llms.txt and llms-full.txt hold only its own pages", async () => {
  const routes = createVersionedLlmsRoutes({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("", productPages) : sourceOf(`/@${id}`, [])),
    basePath: "/docs",
    sections: [codeServerSection],
  });
  const section = routes.section("code-server");
  const index = await section.index.GET();
  assert.equal(index.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(index.headers.get("x-content-type-options"), "nosniff");
  const body = await index.text();
  assert.match(body, /^# code-server documentation\n\ncode-server runs VS Code/);
  assert.match(body, /\/docs\/code-server\/llms-full\.txt holds all of them/);
  assert.deepEqual(body.match(/^- .+$/gm), [
    "- [code-server](/docs/code-server/): Run VS Code anywhere.",
    "- [Install](/docs/code-server/install/)",
  ]);
  const full = await (await section.full.GET()).text();
  assert.deepEqual(full.match(/^# .+$/gm), [
    "# code-server (/docs/code-server/)",
    "# Install (/docs/code-server/install/)",
  ]);
  assert.match(full, /Install it\./);
  assert.doesNotMatch(full, /Admin body/);
});

test("a pass without the section's pages answers 404 for it and leaves the root link out", async () => {
  const routes = createVersionedLlmsRoutes({
    versions,
    source: (id) => (id === "0.2" ? sourceOf("", fixturePages) : sourceOf(`/@${id}`, [])),
    sections: [codeServerSection],
  });
  assert.equal((await routes.section("code-server").index.GET()).status, 404);
  assert.equal((await routes.section("code-server").full.GET()).status, 404);
  assert.doesNotMatch(await (await routes.index.GET()).text(), /code-server/);
});

test("the section filter matches the first route segment, not a prefix of it", async () => {
  const routes = createLlmsRoutes(
    sourceOf("", [
      ...productPages,
      { slugs: ["code-server-faq"], title: "Not code-server", body: "x\n" },
    ]),
    { sections: [codeServerSection] },
  );
  const root = await (await routes.index.GET()).text();
  assert.match(root, /^- \[Not code-server]\(\/code-server-faq\/\)$/m);
  const section = await (await routes.section("code-server").index.GET()).text();
  assert.doesNotMatch(section, /code-server-faq/);
});

test("asking for a section that was not configured throws", () => {
  const routes = createLlmsRoutes(sourceOf("", fixturePages));
  assert.throws(() => routes.section("code-server"), /no llms section "code-server"/);
});
