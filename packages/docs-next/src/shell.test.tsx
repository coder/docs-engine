import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsArticle } from "./article.js";
import { DocsProvider } from "./provider.js";
import { DocsShell } from "./shell.js";
import type { DocsSource } from "./types.js";

// A minimal stand-in for a Fumadocs loader output, matching the mocks in
// index.test.ts / versioned.test.tsx: only the members `DocsLayout`/`DocsShell`
// touch (`pageTree`), cast to `DocsSource`.
const mockSource = {
  getPage: () => undefined,
  generateParams: () => [],
  pageTree: { name: "Docs", children: [] },
} as unknown as DocsSource;

// `DocsShell` always renders fumadocs' Next `DocsLayout`, whose sidebar (via
// the Next `RootProvider`) reads `next/navigation`'s `usePathname`/`useRouter`/
// `useParams`. Outside a real Next request — as in this `node:test` run under
// `renderToStaticMarkup` — those hooks read a request-scoped store that
// doesn't exist and suspend indefinitely rather than throwing. `test/setup.mjs`
// registers `test/mock-next-navigation.mjs`, an ESM loader hook that replaces
// just those three hooks with no-op stubs (everything else `next/navigation`
// exports, e.g. `notFound`, passes through to the real module unchanged) so
// `DocsLayout` can render in this environment at all.

test("DocsShell renders with default options", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.match(out, /page content/);
});

test("DocsShell throws when providerOptions carries a provider override", () => {
  // Not expressible in TypeScript (providerOptions is typed without `provider`
  // — refer to `DocsShellProviderOptions`); this exercises the runtime guard
  // that catches a JS caller or a type-assertion past that.
  const providerOptions = { provider: () => null } as unknown as Parameters<
    typeof DocsShell
  >[0]["providerOptions"];
  assert.throws(
    () =>
      renderToStaticMarkup(
        <DocsShell source={mockSource} providerOptions={providerOptions}>
          <p>page content</p>
        </DocsShell>,
      ),
    /DocsShell renders fumadocs' Next\.js DocsLayout.*requires the Next provider/,
  );
});

test("DocsShell renders with search disabled", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource} providerOptions={{ search: { enabled: false } }}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.match(out, /page content/);
});

test("DocsShell accepts a topBanner and places it before the layout", () => {
  // The shell's element tree is inspected without rendering DocsLayout (see the
  // file header): the returned element must be DocsProvider, and its first
  // child must be the top-banner wrapper carrying the passed topBanner.
  const element = DocsShell({
    source: { pageTree: { name: "root", children: [] } } as never,
    children: null,
    topBanner: <span data-testid="banner">beta</span>,
  }) as unknown as { type: unknown; props: { children: unknown } };
  assert.equal(element.type, DocsProvider);
  const children = element.props.children as {
    props?: {
      "data-top-banner"?: string;
      className?: string;
      children?: { props?: { "data-testid"?: string } };
    };
  }[];
  const first = Array.isArray(children) ? children[0] : children;
  assert.equal(first?.props?.["data-top-banner"], "");
  // The slot carries no layout of its own: the banner inside it floats.
  assert.equal(first?.props?.className, undefined);
  assert.equal(first?.props?.children?.props?.["data-testid"], "banner");
});

// The article inside the shell: fumadocs' `DocsPage` reads the layout and
// tree contexts `DocsLayout` provides, so the page's own chrome can only be
// rendered here, not in isolation.
test("a page's small-screen TOC is the inline list, and fumadocs' sticky popover is gone", () => {
  const toc = [
    { title: "Roles", url: "#roles", depth: 2 },
    { title: "Role precedence", url: "#role-precedence", depth: 4 },
    { title: "Next steps", url: "#next-steps", depth: 2 },
  ];
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <DocsArticle
        page={{ title: "Managing users", description: "Manage users.", toc }}
        markdownUrl="/admin/users.md"
      >
        <p>page content</p>
      </DocsArticle>
    </DocsShell>,
  );
  // The order a reader meets on a phone: title, description, the list, the body.
  const title = out.indexOf("Managing users</h1>");
  const description = out.indexOf("Manage users.");
  const inline = out.indexOf('<details data-inline-toc="" open=""');
  const body = out.indexOf("page content");
  assert.ok(title > 0 && description > title && inline > description && body > inline, out);
  assert.match(out, /<summary[^>]*>On this page/);
  assert.doesNotMatch(out, /data-toc-popover/, "the sticky popover is not rendered");
  assert.doesNotMatch(
    out,
    /href="#role-precedence"/,
    "the h4 is beyond the default depth in both lists",
  );
  // The wide-screen sidebar TOC stays, with the same label.
  assert.match(out, /<div id="nd-toc"/);
  assert.match(out, /<h3 id="toc-title"[^>]*>.*?On this page<\/h3>/);
});

test("a page without headings renders neither TOC control", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <DocsArticle page={{ title: "Overview", toc: [] }} markdownUrl="/index.md">
        <p>page content</p>
      </DocsArticle>
    </DocsShell>,
  );
  assert.doesNotMatch(out, /data-inline-toc|data-toc-popover/);
  // Fumadocs leaves its zero-size placeholder in the sidebar TOC's grid area.
  assert.match(out, /id="nd-toc-placeholder"/);
});

test("DocsShell links back to the main site when homeUrl is set", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource} homeUrl="https://coder.com/">
      <p>page content</p>
    </DocsShell>,
  );
  const link = /<a[^>]*data-home-link=""[^>]*>.*?<\/a>/.exec(out)?.[0];
  assert.ok(link, "the footer carries the home link");
  assert.match(link, /href="https:\/\/coder\.com\/"/);
  // Ordinary navigation back to the main site: the same tab, with the rel
  // fumadocs puts on its own external links.
  assert.doesNotMatch(link, /target=/);
  assert.match(link, /rel="noreferrer noopener"/);
  // The visible label is the host; the accessible name adds where it goes,
  // keeping the visible text verbatim inside it.
  assert.match(link, />coder\.com<span class="sr-only"> \(opens the main site\)<\/span>/);
  // Text only: no mark, since one would promise a new tab the link does not open.
  assert.doesNotMatch(link, /<svg/);
  // The header mark still links to the docs home, so the two are distinct.
  assert.match(out, /<a[^>]*href="\/"[^>]*>[^<]*<span[^>]*>[\s\S]*?Coder Docs/);
});

test("DocsShell renders no link to the main site without homeUrl", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.doesNotMatch(out, /data-home-link/);
  assert.doesNotMatch(out, /coder\.com/);
  assert.doesNotMatch(out, /opens the main site/);
});

// `out` is fumadocs' server-rendered markup (see the file header on why this
// suite renders with `renderToStaticMarkup` rather than mounting into jsdom);
// parsing it with the real DOMParser gives a live DOM to query rather than
// pattern-matching the markup as text.
function iconLinks(out: string): HTMLAnchorElement[] {
  const doc = new DOMParser().parseFromString(out, "text/html");
  return [...doc.querySelectorAll<HTMLAnchorElement>("a[aria-label]")];
}

test("DocsShell's icon bar carries every social link, each opening a new tab", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  const links = iconLinks(out);
  for (const [name, href] of [
    ["GitHub", "https://github.com/coder/coder"],
    ["X", "https://twitter.com/coderhq"],
    ["LinkedIn", "https://www.linkedin.com/company/coderhq/"],
    ["Discord", "https://cdr.co/discord-t4v3GFQdEF"],
    ["YouTube", "https://www.youtube.com/channel/UCWexK_ECcUU3vEIdb-VYkfw"],
  ]) {
    const link = links.find((l) => l.getAttribute("aria-label") === `${name} (opens in a new tab)`);
    assert.ok(link, `${name} is in the icon bar`);
    assert.equal(link.getAttribute("href"), href);
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.getAttribute("rel"), "noreferrer noopener");
    const svg = link.querySelector("svg");
    assert.equal(svg?.getAttribute("aria-hidden"), "true", "the glyph is decorative");
    assert.equal(link.querySelector("img"), null);
    assert.equal(link.getAttribute("style"), null);
  }
  assert.ok(
    !links.some((l) => l.getAttribute("aria-label") === "Coder home"),
    "no home mark without homeUrl",
  );
});

test("DocsShell leads the icon bar with Coder's mark to homeUrl, in this tab", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource} homeUrl="https://coder.com/">
      <p>page content</p>
    </DocsShell>,
  );
  const links = iconLinks(out);
  const home = links.find((l) => l.getAttribute("aria-label") === "Coder home");
  assert.ok(home, "the icon bar carries the home mark");
  assert.equal(home.getAttribute("href"), "https://coder.com/");
  assert.equal(home.getAttribute("target"), null);
  const svg = home.querySelector("svg");
  assert.equal(svg?.getAttribute("fill"), "currentColor");
  assert.equal(svg?.getAttribute("aria-hidden"), "true");
  assert.ok(
    links.indexOf(home) <
      links.findIndex((l) => l.getAttribute("aria-label")?.startsWith("GitHub")),
    "the home mark comes before GitHub",
  );
});
