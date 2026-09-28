import assert from "node:assert/strict";
import test from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type * as PageTree from "fumadocs-core/page-tree";
import { SidebarProvider } from "fumadocs-ui/components/sidebar/base";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { SidebarFolder } from "./sidebar-folder.js";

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
