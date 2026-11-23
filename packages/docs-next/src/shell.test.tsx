import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { flattenTree } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { useTreeContext } from "fumadocs-ui/contexts/tree";
import { renderToStaticMarkup } from "react-dom/server";
import { renderToFragment } from "../test/dom.js";
import { docsSource, pageFile, renderInShell } from "../test/source.js";
import { DocsArticle } from "./article.js";
import { DocsShell } from "./shell.js";
import { SidebarFolder } from "./sidebar-folder.js";
import { SkipLinkFocus, prepareSkipTarget } from "./skip-link-focus.js";
import { stateBadgesPlugin } from "./state-badges-plugin.js";
import { TocSmoothScroll } from "./toc-smooth-scroll.js";
import { UserContentAnchors } from "./user-content-anchors.js";

// `DocsShell` renders fumadocs' Next `DocsLayout`, whose sidebar reads
// `next/navigation` hooks that suspend outside a Next request;
// `test/mock-next-navigation.mjs` (registered by `test/setup.mjs`) stubs them.

const source = docsSource();
const content = <p data-testid="content">page content</p>;

test("DocsShell renders the docs layout around the page, with search on by default", () => {
  const root = renderInShell(content);
  const layout = root.querySelector("#nd-docs-layout");
  assert.equal(layout?.querySelector('[data-testid="content"]')?.textContent, "page content");
  assert.ok(root.querySelector("button[data-search]"), "the search trigger renders");
});

test("DocsShell throws when providerOptions carries a provider override", () => {
  // A type error as a literal; a wider object, as a JS caller would pass,
  // reaches the runtime guard.
  const providerOptions = { search: { enabled: true }, provider: () => null };
  assert.throws(
    () =>
      renderToFragment(
        <DocsShell source={source} providerOptions={providerOptions}>
          {content}
        </DocsShell>,
      ),
    /DocsShell renders fumadocs' Next\.js DocsLayout.*requires the Next provider/,
  );
});

test("DocsShell renders with search disabled", () => {
  const root = renderToFragment(
    <DocsShell source={source} providerOptions={{ search: { enabled: false } }}>
      {content}
    </DocsShell>,
  );
  assert.ok(root.querySelector('[data-testid="content"]'), "the page renders");
  assert.equal(root.querySelector("button[data-search]"), null, "no search trigger");
});

test("DocsShell renders sidebar folders as split link and toggle rows", () => {
  const element = DocsShell({
    source: { pageTree: { name: "root", children: [] } } as never,
    children: null,
  }) as unknown as {
    props: { children: { props?: { sidebar?: { components?: { Folder?: unknown } } } }[] };
  };
  const layout = element.props.children[3];
  assert.equal(layout?.props?.sidebar?.components?.Folder, SidebarFolder);
});

// Lists each page of the tree the layout holds on the client, which is the tree
// the sidebar renders from and the one every page's flight data carries.
function ClientTreePages() {
  const { full } = useTreeContext();
  return (
    <ul data-testid="client-tree">
      {flattenTree(full.children).map((page) => (
        <li
          key={page.url}
          data-url={page.url}
          data-description={page.description === undefined ? "absent" : "present"}
          data-ref={"$ref" in page ? "present" : "absent"}
        />
      ))}
    </ul>
  );
}

test("DocsShell hands the sidebar a slim tree that still carries the state pills", () => {
  const stateSource = loader({
    baseUrl: "/",
    source: {
      files: [
        pageFile("admin/index.md", { title: "Administration", description: "Run Coder." }),
        pageFile("admin/users.md", { title: "Users", description: "Manage users." }),
        pageFile("licensing.md", {
          title: "Licensing",
          description: "Apply a license.",
          state: ["premium", "beta"],
        }),
      ],
    },
    plugins: [stateBadgesPlugin()],
  });
  const root = renderToFragment(
    <DocsShell source={stateSource}>
      <ClientTreePages />
    </DocsShell>,
  );
  const pages = [...root.querySelectorAll('[data-testid="client-tree"] li')];
  assert.deepEqual(
    pages.map((page) => ({
      url: page.getAttribute("data-url"),
      description: page.getAttribute("data-description"),
      ref: page.getAttribute("data-ref"),
    })),
    [
      { url: "/licensing", description: "absent", ref: "absent" },
      { url: "/admin", description: "absent", ref: "absent" },
      { url: "/admin/users", description: "absent", ref: "absent" },
    ],
  );
  const licensing = root.querySelector('#nd-sidebar a[href="/licensing"]');
  assert.ok(licensing, "the sidebar links the licensing page");
  assert.equal(licensing.firstChild?.textContent, "Licensing");
  assert.deepEqual(
    [...licensing.querySelectorAll("[data-state]")].map((pill) => pill.getAttribute("aria-label")),
    ["Premium", "Beta"],
  );
});

test("DocsShell places a topBanner in an unstyled slot just before the layout", () => {
  const root = renderToFragment(
    <DocsShell source={source} topBanner={<span data-testid="banner">beta</span>}>
      {content}
    </DocsShell>,
  );
  const slot = root.querySelector("[data-top-banner]");
  assert.ok(slot, "the banner slot renders");
  assert.equal(slot.querySelector('[data-testid="banner"]')?.textContent, "beta");
  // The slot carries no layout of its own: the banner inside it floats.
  assert.equal(slot.getAttribute("class"), null);
  assert.equal(slot.nextElementSibling?.id, "nd-docs-layout");
});

test("the first thing in the shell is a skip link to the article, ahead of the banner", () => {
  const root = renderToFragment(
    <DocsShell source={source} topBanner={<a href="/beta">beta</a>}>
      <DocsArticle page={{ title: "Overview", toc: [] }} markdownUrl="/index.md">
        {content}
      </DocsArticle>
    </DocsShell>,
  );
  const firstLink = root.querySelector("a");
  assert.equal(firstLink?.getAttribute("href"), "#nd-page");
  assert.ok(firstLink?.classList.contains("docs-skip-link"));
  assert.equal(firstLink?.textContent, "Skip to content");
  // No permanent tabindex: a mouse click elsewhere in the article would
  // otherwise focus it too (a click focuses the nearest focusable ancestor).
  // SkipLinkFocus adds it only when the skip link itself is used.
  const article = root.querySelector("article#nd-page");
  assert.ok(article, "the article renders");
  assert.equal(article.hasAttribute("tabindex"), false);
});

test("ours is the only skip link a keyboard reaches; the theme removes fumadocs-ui's", () => {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    <DocsShell source={source}>
      <DocsArticle page={{ title: "Overview", toc: [] }} markdownUrl="/index.md">
        {content}
      </DocsArticle>
    </DocsShell>,
  );
  // jsdom can't parse the whole Tailwind sheet, so apply the theme's own rule on its own.
  const css = readFileSync(
    fileURLToPath(new URL("../../docs-theme/src/index.css", import.meta.url)),
    "utf8",
  );
  const start = css.indexOf('a.sr-only[href="#nd-page"]');
  const style = document.createElement("style");
  style.textContent = start === -1 ? "" : css.slice(start, css.indexOf("}", start) + 1);
  document.head.append(style);
  document.body.append(container);
  try {
    const skipLinks = [...container.querySelectorAll<HTMLAnchorElement>('a[href="#nd-page"]')];
    const reachable = skipLinks.filter((a) => getComputedStyle(a).display !== "none");
    assert.deepEqual(
      reachable.map((a) => a.className),
      ["docs-skip-link"],
    );
  } finally {
    container.remove();
    style.remove();
  }
});

test("prepareSkipTarget gives the article a temporary tabindex, removed again on blur", () => {
  const doc = new DOMParser().parseFromString(
    '<html><body><article id="nd-page">content</article></body></html>',
    "text/html",
  );
  const article = doc.getElementById("nd-page") as HTMLElement;
  prepareSkipTarget(doc);
  assert.equal(article.getAttribute("tabindex"), "-1");
  article.dispatchEvent(new Event("blur"));
  assert.equal(article.hasAttribute("tabindex"), false);
});

test("prepareSkipTarget leaves an already-focusable target's tabindex alone", () => {
  const doc = new DOMParser().parseFromString(
    '<html><body><article id="nd-page" tabindex="0">content</article></body></html>',
    "text/html",
  );
  const article = doc.getElementById("nd-page") as HTMLElement;
  prepareSkipTarget(doc);
  assert.equal(article.getAttribute("tabindex"), "0");
});

test("DocsShell mounts the skip-link focus keeper after the layout, the raw-anchor follower and the TOC scroll", () => {
  const element = DocsShell({
    source: { pageTree: { name: "root", children: [] } } as never,
    children: null,
  }) as unknown as { props: { children: { type?: unknown }[] } };
  const children = element.props.children;
  assert.equal(children[children.length - 1]?.type, SkipLinkFocus);
  assert.ok(children.some((child) => child?.type === UserContentAnchors));
  assert.ok(children.some((child) => child?.type === TocSmoothScroll));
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
  const root = renderInShell(
    <DocsArticle
      page={{ title: "Managing users", description: "Manage users.", toc }}
      markdownUrl="/admin/users.md"
    >
      {content}
    </DocsArticle>,
  );
  const page = root.querySelector("#nd-page");
  assert.ok(page, "the article renders");
  // The order a reader meets on a phone: title, description, the list, the body.
  const title = page.querySelector("h1");
  const description = [...page.querySelectorAll("p")].find(
    (p) => p.textContent === "Manage users.",
  );
  const inline = page.querySelector("details[data-inline-toc]");
  const body = page.querySelector('[data-testid="content"]');
  assert.equal(title?.textContent, "Managing users");
  const order = [title, description, inline, body];
  for (const [index, node] of order.entries()) assert.ok(node, `element ${index} renders`);
  for (let i = 1; i < order.length; i++) {
    const before = order[i - 1] as Node;
    const after = order[i] as Node;
    assert.ok(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`);
  }
  assert.equal(inline?.hasAttribute("open"), true);
  assert.equal(inline?.querySelector("summary")?.textContent, "On this page");
  assert.equal(root.querySelector("[data-toc-popover]"), null, "the sticky popover is gone");
  assert.equal(
    root.querySelector('a[href="#role-precedence"]'),
    null,
    "the h4 is beyond the default depth in both lists",
  );
  // The wide-screen sidebar TOC stays, with the same label.
  const sidebarToc = root.querySelector("#nd-toc");
  assert.equal(sidebarToc?.tagName, "NAV");
  assert.equal(sidebarToc?.getAttribute("aria-label"), "On this page");
  assert.ok(sidebarToc?.querySelector("h3#toc-title")?.textContent?.includes("On this page"));
});

test("the article ends in a footer that holds the previous and next page cards", () => {
  const twoPageSource = docsSource([
    pageFile("index.md", { title: "Home" }),
    pageFile("install.md", { title: "Install" }),
  ]);
  // The test loader's `usePathname` is "/", so Home is the page being read.
  const root = renderInShell(
    <DocsArticle page={{ title: "Home", toc: [] }} markdownUrl="/index.md">
      {content}
    </DocsArticle>,
    twoPageSource,
  );
  const article = root.querySelector("main > article#nd-page");
  const footer = article?.lastElementChild;
  assert.equal(footer?.tagName, "FOOTER");
  assert.equal(footer?.querySelector("a")?.getAttribute("href"), "/install");
  assert.equal(root.querySelectorAll("footer").length, 1);
});

test("a synced page ends with Fumadocs' Edit on GitHub link to its versioned source", () => {
  const sourceUrl = "https://github.com/coder/coder/blob/release/2.36/docs/admin/users.md";
  const root = renderInShell(
    <DocsArticle
      page={{
        title: "Managing users",
        toc: [],
        source_url: sourceUrl,
        source_path: "docs/admin/users.md",
      }}
      markdownUrl="/admin/users.md"
    >
      <p>page content</p>
    </DocsArticle>,
  );
  const link = [...root.querySelectorAll("a")].find((a) =>
    a.textContent?.includes("Edit on GitHub"),
  );
  assert.ok(link, "the page carries the Edit on GitHub link");
  assert.equal(link.getAttribute("href"), sourceUrl);
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noreferrer noopener");
  const body = [...root.querySelectorAll("p")].find((p) => p.textContent === "page content");
  assert.ok(body, "the body renders");
  assert.ok(
    body.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    "the link follows the body",
  );
});

test("a page without headings renders neither TOC control", () => {
  const root = renderInShell(
    <DocsArticle page={{ title: "Overview", toc: [] }} markdownUrl="/index.md">
      {content}
    </DocsArticle>,
  );
  assert.ok(root.querySelector("#nd-page h1"), "the article renders");
  assert.equal(root.querySelector("[data-inline-toc]"), null);
  assert.equal(root.querySelector("[data-toc-popover]"), null);
  // Fumadocs leaves its zero-size placeholder in the sidebar TOC's grid area.
  assert.ok(root.querySelector("#nd-toc-placeholder"));
});

test("DocsShell links back to the main site when homeUrl is set", () => {
  const root = renderToFragment(
    <DocsShell source={source} homeUrl="https://coder.com/">
      {content}
    </DocsShell>,
  );
  const link = root.querySelector("a[data-home-link]");
  assert.ok(link, "the footer carries the home link");
  assert.equal(link.getAttribute("href"), "https://coder.com/");
  // Ordinary navigation back to the main site: the same tab, with the rel
  // fumadocs puts on its own external links.
  assert.equal(link.getAttribute("target"), null);
  assert.equal(link.getAttribute("rel"), "noreferrer noopener");
  // The visible label is the host; the accessible name adds where it goes,
  // keeping the visible text verbatim inside it.
  assert.equal(link.textContent, "coder.com (opens the main site)");
  assert.equal(link.querySelector(".sr-only")?.textContent, " (opens the main site)");
  // Text only: no mark, since one would promise a new tab the link does not open.
  assert.equal(link.querySelector("svg"), null);
  // The header mark still links to the docs home, so the two are distinct.
  const homeMarks = [...root.querySelectorAll('a[href="/"]')];
  assert.ok(homeMarks.some((a) => a.textContent?.includes("Coder Docs")));
});

test("DocsShell renders no link to the main site without homeUrl", () => {
  const root = renderInShell(content);
  assert.equal(root.querySelector("[data-home-link]"), null);
  assert.equal(root.querySelector('a[href*="coder.com"]'), null);
  assert.doesNotMatch(root.textContent ?? "", /coder\.com|opens the main site/);
});

test("DocsShell's icon bar carries every social link, each opening a new tab", () => {
  const root = renderInShell(content);
  const links = [...root.querySelectorAll<HTMLAnchorElement>("a[aria-label]")];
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
  const root = renderToFragment(
    <DocsShell source={source} homeUrl="https://coder.com/">
      {content}
    </DocsShell>,
  );
  const links = [...root.querySelectorAll<HTMLAnchorElement>("a[aria-label]")];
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

test("the sidebar footer carries the display settings button in place of fumadocs' theme switch", () => {
  const fragment = renderToFragment(<DocsShell source={source}>{content}</DocsShell>);
  const toggles = fragment.querySelectorAll("#nd-sidebar [data-theme-toggle]");
  assert.equal(toggles.length, 1);
  const buttons = toggles[0]?.querySelectorAll("button") ?? [];
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0]?.getAttribute("aria-label"), "Display settings");
  assert.equal(buttons[0]?.getAttribute("aria-expanded"), "false");
  assert.equal(fragment.querySelector('[aria-label="Toggle Theme"]'), null);
});

test("DocsShell puts sidebarFooter above the home link and the copyright notice", () => {
  const root = renderToFragment(
    <DocsShell
      source={source}
      homeUrl="https://coder.com/"
      sidebarFooter={
        <button type="button" data-footer-extra="">
          Cookie preferences
        </button>
      }
    >
      {content}
    </DocsShell>,
  );
  const extra = root.querySelector("[data-footer-extra]");
  const homeLink = root.querySelector("[data-home-link]");
  const copyright = [...root.querySelectorAll("p")].find((p) =>
    p.textContent?.includes("All Rights Reserved"),
  );
  assert.ok(extra, "the footer carries the extra content");
  assert.ok(homeLink, "the footer carries the home link");
  assert.ok(copyright, "the footer carries the copyright notice");
  assert.ok(
    extra?.compareDocumentPosition(homeLink as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    "the footer extra content comes before the home link",
  );
  assert.ok(
    extra?.compareDocumentPosition(copyright as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    "the footer extra content comes before the copyright notice",
  );
});

test("DocsShell renders no extra footer content without sidebarFooter", () => {
  const root = renderInShell(content);
  assert.ok(!root.textContent?.includes("Cookie preferences"));
});
