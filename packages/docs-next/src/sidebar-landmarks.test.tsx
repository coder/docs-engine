import assert from "node:assert/strict";
import test from "node:test";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { type ReactNode, act } from "react";
import { createRoot } from "react-dom/client";
import { DocsArticle } from "./article.js";
import { DocsShell } from "./shell.js";
import { SIDEBAR_NAV_LABEL, markSidebars } from "./sidebar-landmarks.js";
import type { DocsPageData, DocsSource } from "./types.js";

// The test loader's `usePathname` is "/", so the Home page is current.
const body = () => <p>page content</p>;
const files: VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] = [
  { type: "page", path: "index.md", data: { title: "Home", body, toc: [] } },
  { type: "page", path: "admin/index.md", data: { title: "Admin", body, toc: [] } },
  { type: "page", path: "admin/users.md", data: { title: "Users", body, toc: [] } },
];
const source: DocsSource = loader({ baseUrl: "/", source: { files } });

async function mountShell(page?: ReactNode) {
  document.body.innerHTML = "";
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  await act(async () => {
    root.render(<DocsShell source={source}>{page ?? <p>page content</p>}</DocsShell>);
  });
  return { mount, unmount: () => act(() => root.unmount()) };
}

const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));

test("the sidebar's page tree is the one Documentation navigation, and holds none of the sidebar's controls", async () => {
  const { mount, unmount } = await mountShell();
  const navs = mount.querySelectorAll(`#nd-sidebar [role="navigation"]`);
  assert.equal(navs.length, 1);
  const nav = navs[0];
  assert.equal(nav?.getAttribute("aria-label"), SIDEBAR_NAV_LABEL);
  assert.equal(nav?.querySelector("a[href='/admin']")?.textContent, "Admin");
  // The collapse toggle and the theme switch stay outside the landmark.
  const sidebar = mount.querySelector("#nd-sidebar");
  assert.ok(sidebar?.querySelector("button"), "the sidebar has its controls");
  assert.equal(nav?.querySelector("button[aria-label], [data-theme-toggle]"), null);
  await unmount();
});

test("exactly one sidebar link is the current page: the one Fumadocs highlights", async () => {
  const { mount, unmount } = await mountShell();
  const current = mount.querySelectorAll("#nd-sidebar [aria-current]");
  assert.equal(current.length, 1);
  assert.equal(current[0]?.getAttribute("aria-current"), "page");
  assert.equal(current[0]?.getAttribute("href"), "/");
  assert.equal(current[0]?.getAttribute("data-active"), "true");
  await unmount();
});

test("aria-current follows the highlight when it moves", async () => {
  const { mount, unmount } = await mountShell();
  const home = mount.querySelector("#nd-sidebar a[href='/']");
  const admin = mount.querySelector("#nd-sidebar a[href='/admin']");
  home?.setAttribute("data-active", "false");
  admin?.setAttribute("data-active", "true");
  await flush();
  assert.equal(home?.hasAttribute("aria-current"), false);
  assert.equal(admin?.getAttribute("aria-current"), "page");
  await unmount();
});

test("the mobile drawer's copy of the tree is marked the same way when it mounts", async () => {
  const { mount, unmount } = await mountShell();
  const drawer = document.createElement("aside");
  drawer.id = "nd-sidebar-mobile";
  drawer.innerHTML = `
    <div data-radix-scroll-area-viewport="">
      <a href="/" data-active="true">Home</a>
      <a href="/admin" data-active="false">Admin</a>
    </div>`;
  mount.append(drawer);
  await flush();
  const nav = drawer.querySelector("[role='navigation']");
  assert.equal(nav?.getAttribute("aria-label"), SIDEBAR_NAV_LABEL);
  assert.deepEqual(
    [...drawer.querySelectorAll("[aria-current='page']")].map((a) => a.getAttribute("href")),
    ["/"],
  );
  await unmount();
});

test("markSidebars leaves links outside the sidebars alone", () => {
  // marker
  document.body.innerHTML = `
    <aside id="nd-sidebar"><div data-radix-scroll-area-viewport=""><a data-active="true" href="/">Home</a></div></aside>
    <nav id="nd-toc"><a data-active="true" href="#install">Install</a></nav>`;
  markSidebars(document);
  assert.equal(document.querySelector("#nd-toc a")?.hasAttribute("aria-current"), false);
  assert.equal(document.querySelector("#nd-sidebar a")?.getAttribute("aria-current"), "page");
});

test("the observer only rescans the sidebars for a mutation that could have changed one", async () => {
  const { mount, unmount } = await mountShell();
  const toc = document.createElement("nav");
  toc.id = "nd-toc";
  const tocLink = document.createElement("a");
  tocLink.setAttribute("data-active", "true");
  toc.append(tocLink);
  document.body.append(toc);
  let rescans = 0;
  const originalQuerySelectorAll = document.querySelectorAll.bind(document);
  document.querySelectorAll = ((selector: string) => {
    if (selector === "#nd-sidebar, #nd-sidebar-mobile") rescans++;
    return originalQuerySelectorAll(selector);
  }) as typeof document.querySelectorAll;
  try {
    rescans = 0;
    const unrelated = document.createElement("div");
    document.body.append(unrelated);
    await flush();
    assert.equal(rescans, 0, "an unrelated node added outside the sidebars should not rescan");

    tocLink.setAttribute("data-active", "false");
    await flush();
    assert.equal(rescans, 0, "the TOC's own data-active change should not rescan the sidebars");

    const sidebarLink = mount.querySelector("#nd-sidebar a[data-active]");
    sidebarLink?.setAttribute("data-active", "false");
    await flush();
    assert.ok(rescans > 0, "a data-active change inside the sidebar should still rescan");
  } finally {
    document.querySelectorAll = originalQuerySelectorAll;
    await unmount();
  }
});

test("each navigation on a page has its own name, and the two TOCs never show at once", async () => {
  const toc = [
    { title: "Install", url: "#install", depth: 2 },
    { title: "Configure", url: "#configure", depth: 2 },
  ];
  const { mount, unmount } = await mountShell(
    <DocsArticle page={{ title: "Home", toc }} markdownUrl="/index.md">
      <p>page content</p>
    </DocsArticle>,
  );
  const navs = [...mount.querySelectorAll("nav, [role='navigation']")];
  assert.deepEqual(navs.map((nav) => nav.getAttribute("aria-label")).sort(), [
    SIDEBAR_NAV_LABEL,
    "On this page",
    "On this page",
  ]);
  for (const nav of navs) {
    assert.equal(nav.parentElement?.closest("nav, [role='navigation']"), null, "no nested nav");
  }
  // The inline list shows below xl and the wide one from xl up.
  const [inline, wide] = navs.filter((nav) => nav.getAttribute("aria-label") === "On this page");
  assert.ok(inline?.closest("details")?.classList.contains("xl:hidden"));
  assert.ok(wide?.classList.contains("max-xl:hidden"));
  await unmount();
});
