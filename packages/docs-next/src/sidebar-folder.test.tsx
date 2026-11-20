import assert from "node:assert/strict";
import test from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type * as PageTree from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { SidebarProvider } from "fumadocs-ui/components/sidebar/base";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { pageFile } from "../test/source.js";
import { DocsShell } from "./shell.js";
import { SidebarFolder } from "./sidebar-folder.js";
import { stateBadgesPlugin } from "./state-badges-plugin.js";

const withPage: PageTree.Folder = {
  type: "folder",
  name: "Admin",
  index: { type: "page", name: "Admin", url: "/admin" },
  children: [{ type: "page", name: "Users", url: "/admin/users" }],
};

const pageless: PageTree.Folder = {
  type: "folder",
  name: "Guides",
  children: [{ type: "page", name: "Intro", url: "/guides/intro" }],
};

let root: Root | undefined;

async function mount(item: PageTree.Folder) {
  root?.unmount();
  document.body.innerHTML = '<div id="mount"></div>';
  root = createRoot(document.getElementById("mount") as HTMLElement);
  await act(async () =>
    root?.render(
      <FrameworkProvider
        usePathname={() => "/"}
        useRouter={() => ({ push() {}, refresh() {} })}
        useParams={() => ({})}
      >
        <SidebarProvider>
          <SidebarFolder item={item}>
            <a href="/child">child</a>
          </SidebarFolder>
        </SidebarProvider>
      </FrameworkProvider>,
    ),
  );
  return document.getElementById("mount") as HTMLElement;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function tabStops(scope: Element) {
  return [...scope.querySelectorAll<HTMLElement>("a[href], button")].filter(
    (el) => !el.closest("[hidden]") && el.tabIndex >= 0,
  );
}

test("a folder with a page renders a link and a separate toggle button", async () => {
  const mount_ = await mount(withPage);
  const row = mount_.querySelector("[data-folder-row]") as HTMLElement;
  const link = row.querySelector("a") as HTMLAnchorElement;
  const toggle = row.querySelector("button") as HTMLButtonElement;
  assert.equal(link.getAttribute("href"), "/admin");
  assert.equal(link.contains(toggle), false);
  assert.equal(toggle.type, "button");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.match(toggle.textContent ?? "", /Admin section/);
});

test("the chevron sits in its own inset square inside the toggle", async () => {
  const mount_ = await mount(withPage);
  const toggle = mount_.querySelector("[data-folder-row] button") as HTMLButtonElement;
  const square = toggle.querySelector("[data-folder-chevron]");
  assert.equal(square?.querySelector("svg")?.getAttribute("aria-hidden"), "true");
});

test("the toggle expands and collapses without navigating", async () => {
  const mount_ = await mount(withPage);
  const link = mount_.querySelector("[data-folder-row] a") as HTMLAnchorElement;
  const toggle = mount_.querySelector("[data-folder-row] button") as HTMLButtonElement;
  let linkClicks = 0;
  link.addEventListener("click", () => linkClicks++);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  const label = toggle.textContent;
  await click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(
    toggle.textContent,
    label,
    "the name says what the control is; only aria-expanded says whether it's open",
  );
  const controls = toggle.getAttribute("aria-controls");
  assert.ok(controls);
  const panel = document.getElementById(controls);
  assert.ok(panel?.textContent?.includes("child"));
  await click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(linkClicks, 0);
});

test("the name link still navigates", async () => {
  const mount_ = await mount(withPage);
  const link = mount_.querySelector("[data-folder-row] a") as HTMLAnchorElement;
  let prevented: boolean | undefined;
  link.addEventListener("click", (e) => {
    prevented = e.defaultPrevented;
    e.preventDefault();
  });
  await click(link);
  assert.equal(prevented, false);
});

test("clicking the name reopens a section the reader collapsed, and never closes it", async () => {
  const mount_ = await mount(withPage);
  const link = mount_.querySelector("[data-folder-row] a") as HTMLAnchorElement;
  const toggle = mount_.querySelector("[data-folder-row] button") as HTMLButtonElement;
  link.addEventListener("click", (e) => e.preventDefault());
  await click(toggle);
  await click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  await click(link);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  await click(link);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
});

test("a split row has two tab stops, the link then the toggle", async () => {
  const mount_ = await mount(withPage);
  const stops = tabStops(mount_.querySelector("[data-folder-row]") as HTMLElement);
  assert.deepEqual(
    stops.map((el) => el.tagName),
    ["A", "BUTTON"],
  );
});

test("a pageless folder is a single full-row toggle", async () => {
  const mount_ = await mount(pageless);
  const trigger = mount_.querySelector("button[aria-expanded]") as HTMLButtonElement;
  assert.equal(mount_.querySelector("[data-folder-row]"), null);
  assert.match(trigger.textContent ?? "", /Guides/);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  await click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
});

// A page stored as `x/index.md` with nothing beside it is still a folder to the loader, with no
// children; the sync gives every directory a meta.json titled from the manifest, as here.
const corpus = loader({
  baseUrl: "/",
  plugins: [stateBadgesPlugin()],
  source: {
    files: [
      pageFile("index.md", { title: "Home" }),
      pageFile("admin/index.md", { title: "Administration" }),
      pageFile("admin/users.md", { title: "Users" }),
      pageFile("admin/external-auth/index.md", {
        title: "External Authentication",
        state: ["premium"],
      }),
      { type: "meta", path: "admin/external-auth/meta.json", data: { title: "External auth" } },
      pageFile("tools/index.md", { title: "Tools" }),
      pageFile("guides/intro.md", { title: "Intro" }),
    ],
  },
});

async function mountCorpus(pathname: string) {
  root?.unmount();
  window.history.replaceState(null, "", pathname);
  document.body.innerHTML = '<div id="mount"></div>';
  root = createRoot(document.getElementById("mount") as HTMLElement);
  await act(async () =>
    root?.render(
      <DocsShell source={corpus}>
        <p>page content</p>
      </DocsShell>,
    ),
  );
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
  return document.querySelector("#nd-sidebar [role='navigation']") as HTMLElement;
}

function sidebarLink(nav: HTMLElement, href: string) {
  const links = nav.querySelectorAll<HTMLAnchorElement>(`a[href='${href}']`);
  assert.equal(links.length, 1, `one sidebar link to ${href}`);
  return links[0] as HTMLAnchorElement;
}

// Elements are compared by identity: a failing assert.equal on two jsdom nodes never finishes diffing them.
function assertLikePage(link: HTMLAnchorElement, page: HTMLAnchorElement) {
  const dataAttributes = (el: Element) =>
    el.getAttributeNames().filter((name) => name.startsWith("data-"));
  assert.ok(link.parentElement === page.parentElement, "sits in the list beside its sibling pages");
  assert.deepEqual([...link.classList].sort(), [...page.classList].sort(), "styled as a page");
  assert.equal(link.getAttribute("style"), page.getAttribute("style"), "indented as a page");
  assert.deepEqual(dataAttributes(link), dataAttributes(page));
  assert.ok(link.closest("[data-folder-row]") === null, "not a split folder row");
  assert.ok(link.querySelector("svg") === null, "no chevron");
}

test("a folder with a page and no children renders as a plain page link", async () => {
  const nav = await mountCorpus("/admin/external-auth");
  const link = sidebarLink(nav, "/admin/external-auth");
  assertLikePage(link, sidebarLink(nav, "/admin/users"));
  assert.equal(link.firstChild?.textContent, "External Authentication", "the page's own title");
  assert.deepEqual(
    [...link.querySelectorAll(".docs-state-pill")].map((pill) => pill.getAttribute("data-state")),
    ["premium"],
  );
  assert.equal(link.getAttribute("data-active"), "true");
  assert.equal(link.getAttribute("aria-current"), "page");
  assert.ok(
    link.parentElement?.querySelector(":scope > button, :scope > [data-folder-toggle]") === null,
    "no toggle beside it",
  );
});

test("a childless folder at the top level renders like the top-level pages", async () => {
  const nav = await mountCorpus("/");
  const link = sidebarLink(nav, "/tools");
  assertLikePage(link, sidebarLink(nav, "/"));
  assert.equal(link.getAttribute("data-active"), "false");
  assert.equal(link.hasAttribute("aria-current"), false);
});

test("only folders with children get a toggle and expandable content", async () => {
  const nav = await mountCorpus("/admin/external-auth");
  const toggles = [...nav.querySelectorAll("button[aria-expanded]")];
  assert.deepEqual(
    toggles.map((button) => button.textContent),
    ["Administration section", "Guides"],
  );
  const admin = nav.querySelector("[data-folder-row] [data-folder-toggle]");
  assert.equal(admin?.getAttribute("aria-expanded"), "true", "the current page's section is open");
  const panel = document.getElementById(admin?.getAttribute("aria-controls") ?? "");
  assert.deepEqual(
    [...(panel?.querySelectorAll("a[href]") ?? [])].map((a) => a.getAttribute("href")),
    ["/admin/users", "/admin/external-auth"],
  );
});

test("the server-rendered folder link is the current page only on its own page", () => {
  const html = (pathname: string) => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <FrameworkProvider
        usePathname={() => pathname}
        useRouter={() => ({ push() {}, refresh() {} })}
        useParams={() => ({})}
      >
        <SidebarProvider>
          <SidebarFolder item={withPage}>
            <a href="/child">child</a>
          </SidebarFolder>
        </SidebarProvider>
      </FrameworkProvider>,
    );
    return container.querySelector("a[data-folder-link]");
  };
  assert.equal(html("/admin")?.getAttribute("aria-current"), "page");
  assert.equal(html("/admin/users")?.hasAttribute("aria-current"), false);
});
