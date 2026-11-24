import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { syncDocSource } from "@coder/docs-build";
import { createLocalTreeProvider } from "@coder/docs-sources";
import { MAX_SEO_TITLE_CHARS, isSeoTitle } from "@coder/docs-transforms";
import { productTitle } from "../lib/products.ts";
import { CODE_SERVER_SEO_TITLES, codeServerSyncOptions } from "./code-server-source.mjs";
import { readCodeServerPin } from "./publish/code-server-pin.mjs";

// CI's `code-server pin` job sets this to the pinned checkout's docs/; locally it stays unset.
const docsRoot = process.env.DOCS_CODE_SERVER_ROOT;
const skip = docsRoot
  ? false
  : "DOCS_CODE_SERVER_ROOT is not set; CI runs this against the pinned code-server checkout";

function checkoutHead(root) {
  return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function frontmatterString(markdown, key) {
  const lines = markdown.split("\n");
  assert.equal(lines[0], "---", "page has no frontmatter");
  const end = lines.indexOf("---", 1);
  const line = lines.slice(1, end).find((entry) => entry.startsWith(`${key}: `));
  return line === undefined ? undefined : JSON.parse(line.slice(key.length + 2));
}

async function headTitles(out, routes) {
  const titles = new Map();
  for (const route of routes) {
    const flat = path.join(out, "content", route === "" ? "index.md" : `${route}.md`);
    const file = existsSync(flat) ? flat : path.join(out, "content", route, "index.md");
    const markdown = await readFile(file, "utf8");
    const seoTitle = CODE_SERVER_SEO_TITLES[route];
    const title = frontmatterString(markdown, "title");
    const { absolute } = productTitle(
      seoTitle === undefined ? title : { absolute: seoTitle },
      "code-server",
    );
    titles.set(route, { absolute });
  }
  return titles;
}

test(
  "the pinned code-server docs keep their SEO titles valid, unique and in step with the pages",
  { skip },
  async (t) => {
    const pin = readCodeServerPin();
    assert.equal(
      checkoutHead(path.dirname(docsRoot)),
      pin.ref,
      `DOCS_CODE_SERVER_ROOT is not a checkout of the pinned commit ${pin.ref}`,
    );

    const out = await mkdtemp(path.join(tmpdir(), "code-server-seo-"));
    t.after(() => rm(out, { recursive: true, force: true }));
    const version = { id: "code-server", label: "code-server", ref: pin.ref, latest: true };
    const source = await createLocalTreeProvider({ docsRoot, version }).loadVersion(version);
    const { pages } = await syncDocSource(source, {
      contentDir: path.join(out, "content"),
      publicDir: path.join(out, "public"),
      strict: true,
      ...codeServerSyncOptions({ id: "0.2", latest: true }),
      seoTitles: {},
    });
    const titles = await headTitles(out, pages);

    const stale = Object.keys(CODE_SERVER_SEO_TITLES).filter((route) => !pages.includes(route));
    assert.deepEqual(
      stale,
      [],
      `CODE_SERVER_SEO_TITLES names routes the pinned manifest does not publish (pages: ${JSON.stringify(pages.toSorted())})`,
    );

    const unusable = [...titles].filter(([, { absolute }]) => !isSeoTitle(absolute));
    assert.deepEqual(
      unusable.map(
        ([route, { absolute }]) => `${JSON.stringify(route)}: ${JSON.stringify(absolute)}`,
      ),
      [],
      "pages whose head title is not one non-blank line",
    );

    const overlong = [...titles].filter(
      ([, { absolute }]) => absolute.length > MAX_SEO_TITLE_CHARS,
    );
    assert.deepEqual(
      overlong.map(
        ([route, { absolute }]) => `${JSON.stringify(route)}: ${absolute.length} characters`,
      ),
      [],
      `head titles over ${MAX_SEO_TITLE_CHARS} characters`,
    );

    const routesByTitle = new Map();
    for (const [route, { absolute }] of titles) {
      routesByTitle.set(absolute, [...(routesByTitle.get(absolute) ?? []), route]);
    }
    const shared = [...routesByTitle].filter(([, routes]) => routes.length > 1);
    assert.deepEqual(
      shared.map(([title, routes]) => `${JSON.stringify(title)}: ${JSON.stringify(routes)}`),
      [],
      "pages that share a head title",
    );
  },
);
