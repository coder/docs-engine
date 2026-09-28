import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderToFragment } from "../test/dom.js";
import { DocsArticle } from "./article.js";
import { DocsProvider } from "./provider.js";
import { DocsShell } from "./shell.js";
import type { DocsSource } from "./types.js";

// Finds the text node whose trimmed content is `text`, so DOM order (not markup
// order) can be asserted with `compareDocumentPosition`.
function textNode(root: Node, text: string): Node {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.trim() === text) return node;
  }
  throw new Error(`no text node matching ${JSON.stringify(text)}`);
}

function isBefore(a: Node, b: Node): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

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
  const out = renderToFragment(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.ok(out.textContent?.includes("page content"));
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
  const out = renderToFragment(
    <DocsShell source={mockSource} providerOptions={{ search: { enabled: false } }}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.ok(out.textContent?.includes("page content"));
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
  const out = renderToFragment(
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
  const title = out.querySelector("h1");
  assert.ok(title, "the title renders");
  assert.ok(title.textContent?.includes("Managing users"));
  const description = textNode(out, "Manage users.");
  const inline = out.querySelector("details[data-inline-toc]");
  assert.ok(inline, "the inline TOC renders");
  assert.equal(inline.getAttribute("open"), "", "the inline TOC is open by default");
  const body = textNode(out, "page content");
  assert.ok(isBefore(title, description), "description follows the title");
  assert.ok(isBefore(description, inline), "the inline TOC follows the description");
  assert.ok(isBefore(inline, body), "the body follows the inline TOC");
  assert.ok(out.querySelector("summary")?.textContent?.includes("On this page"));
  assert.equal(out.querySelector("[data-toc-popover]"), null, "the sticky popover is not rendered");
  assert.equal(
    out.querySelector('a[href="#role-precedence"]'),
    null,
    "the h4 is beyond the default depth in both lists",
  );
  // The wide-screen sidebar TOC stays, with the same label.
  const sidebarToc = out.querySelector("#nd-toc");
  assert.equal(sidebarToc?.tagName, "DIV");
  assert.ok(sidebarToc.querySelector("h3#toc-title")?.textContent?.includes("On this page"));
});

test("a page without headings renders neither TOC control", () => {
  const out = renderToFragment(
    <DocsShell source={mockSource}>
      <DocsArticle page={{ title: "Overview", toc: [] }} markdownUrl="/index.md">
        <p>page content</p>
      </DocsArticle>
    </DocsShell>,
  );
  assert.equal(out.querySelector("[data-inline-toc], [data-toc-popover]"), null);
  // Fumadocs leaves its zero-size placeholder in the sidebar TOC's grid area.
  assert.ok(out.querySelector("#nd-toc-placeholder"));
});

test("DocsShell links back to the main site when homeUrl is set", () => {
  const out = renderToFragment(
    <DocsShell source={mockSource} homeUrl="https://coder.com/">
      <p>page content</p>
    </DocsShell>,
  );
  const link = out.querySelector("a[data-home-link]");
  assert.ok(link, "the footer carries the home link");
  assert.equal(link.getAttribute("href"), "https://coder.com/");
  // Ordinary navigation back to the main site: the same tab, with the rel
  // fumadocs puts on its own external links.
  assert.equal(link.getAttribute("target"), null);
  assert.equal(link.getAttribute("rel"), "noreferrer noopener");
  // The visible label is the host; the accessible name adds where it goes,
  // keeping the visible text verbatim inside it.
  assert.equal(link.firstChild?.textContent, "coder.com");
  assert.equal(link.querySelector("span.sr-only")?.textContent, " (opens the main site)");
  // Text only: no mark, since one would promise a new tab the link does not open.
  assert.equal(link.querySelector("svg"), null);
  // The header mark still links to the docs home, so the two are distinct.
  const headerLink = out.querySelector('a[href="/"]');
  assert.ok(headerLink?.querySelector("span")?.textContent?.includes("Coder Docs"));
});

test("DocsShell renders no link to the main site without homeUrl", () => {
  const out = renderToFragment(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.equal(out.querySelector("[data-home-link]"), null);
  const hosts = [...out.querySelectorAll("a[href]")].map(
    (a) => new URL(a.getAttribute("href") ?? "", "https://docs.invalid").hostname,
  );
  assert.ok(hosts.every((host) => host !== "coder.com" && !host.endsWith(".coder.com")));
  assert.ok(!out.textContent?.includes("opens the main site"));
});
