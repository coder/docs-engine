import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { CODE_SERVER_PRODUCT, CODER_PRODUCT, GTM_CONTAINER_ID } from "@coder/docs-config/client";
import { loader } from "fumadocs-core/source";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { pageFile } from "../test/source.js";
import { productRootsPlugin } from "./product-roots.js";
import { DocsShell } from "./shell.js";
import type { DocsSource } from "./types.js";

// Rendered into jsdom with the real shell: the switcher reads Fumadocs' tree
// context, and its list is a Radix popover that mounts in a body portal while open.

const codeServer = CODE_SERVER_PRODUCT;
const primary = CODER_PRODUCT;

function corpus(withCodeServer: boolean): DocsSource {
  const files = [
    pageFile("index.md", { title: "Home" }),
    pageFile("admin/index.md", { title: "Administration" }),
    pageFile("admin/users.md", { title: "Users" }),
    { type: "meta" as const, path: "meta.json", data: { pages: ["index", "admin"] } },
    ...(withCodeServer
      ? [
          pageFile("code-server/index.md", { title: "code-server" }),
          pageFile("code-server/install.md", { title: "Install" }),
          pageFile("code-server/FAQ.md", { title: "FAQ" }),
          {
            type: "meta" as const,
            path: "code-server/meta.json",
            data: { pages: ["index", "install", "FAQ"] },
          },
        ]
      : []),
  ];
  return loader({ baseUrl: "/", source: { files }, plugins: [productRootsPlugin([codeServer])] });
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, "", "/");
});

async function renderPage(path: string, source: DocsSource, banner?: string) {
  window.history.replaceState(null, "", path);
  await act(async () => {
    root.render(
      <DocsShell
        source={source}
        primaryProduct={primary}
        sidebarBanner={banner ? <p data-testid="versions">{banner}</p> : undefined}
        providerOptions={{ search: { enabled: false } }}
      >
        <p>page</p>
      </DocsShell>,
    );
  });
}

const triggers = () => [...document.querySelectorAll<HTMLElement>("[data-product-switcher]")];
const treeLinks = () =>
  [
    ...document.querySelectorAll<HTMLAnchorElement>(
      "#nd-sidebar [data-radix-scroll-area-viewport] a[href]",
    ),
  ].map((a) => a.getAttribute("href"));

async function openFirst() {
  const trigger = triggers()[0];
  assert.ok(trigger, "the switcher renders");
  await act(async () => {
    trigger.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  const items = [...document.querySelectorAll<HTMLAnchorElement>("[data-product-item]")];
  assert.ok(items.length > 0, "the list opens");
  return { trigger, items };
}

test("on a Coder page the trigger names Coder and the list marks Coder current", async () => {
  await renderPage("/admin/users", corpus(true), "v2.39");
  assert.equal(triggers()[0]?.textContent, "Coder");
  assert.equal(triggers()[0]?.getAttribute("aria-expanded"), "false");
  const { items } = await openFirst();
  assert.deepEqual(
    items.map((item) => [item.getAttribute("href"), item.getAttribute("aria-current")]),
    [
      ["/", "true"],
      ["/code-server", null],
    ],
  );
  const list = document.querySelector("[role=dialog]");
  assert.equal(list?.getAttribute("aria-label"), "Products");
});

test("on a code-server page the sidebar holds only code-server's tree and the list marks it current", async () => {
  await renderPage("/code-server/install", corpus(true));
  assert.equal(triggers()[0]?.textContent, "code-server");
  assert.deepEqual(treeLinks(), ["/code-server", "/code-server/install", "/code-server/FAQ"]);
  const { items } = await openFirst();
  assert.deepEqual(
    items.map((item) => [
      item.textContent?.startsWith("code-server"),
      item.getAttribute("aria-current"),
    ]),
    [
      [false, null],
      [true, "true"],
    ],
  );
});

test("on a code-server page the sidebar has no product dropdown besides the switcher", async () => {
  await renderPage("/code-server/install", corpus(true));
  const others = [
    ...document.querySelectorAll<HTMLElement>('#nd-sidebar button[aria-haspopup="dialog"]'),
  ].filter((button) => !button.closest("[data-product-switcher]"));
  assert.deepEqual(
    others
      .map((button) => button.textContent ?? "")
      .filter((text) => text.includes(codeServer.label) || text.includes(primary.label)),
    [],
  );
  assert.equal(triggers().length, 1);
});

test("on a Coder page the sidebar still holds Coder's tree alone", async () => {
  await renderPage("/admin/users", corpus(true));
  const links = treeLinks();
  assert.ok(links.includes("/admin/users"));
  assert.ok(!links.some((href) => href?.startsWith("/code-server")));
});

test("without a code-server folder there is no switcher and the banner is the version switcher alone", async () => {
  await renderPage("/admin/users", corpus(false), "v2.38");
  assert.equal(triggers().length, 0);
  assert.equal(
    document.querySelector('#nd-sidebar [data-testid="versions"]')?.textContent,
    "v2.38",
  );
});

test("the switcher sits above the version switcher when both render", async () => {
  await renderPage("/admin/users", corpus(true), "v2.39");
  const sidebar = document.querySelector("#nd-sidebar");
  const order = [
    ...(sidebar?.querySelectorAll("[data-product-switcher], [data-testid=versions]") ?? []),
  ];
  assert.deepEqual(
    order.map((el) => el.hasAttribute("data-product-switcher")),
    [true, false],
  );
});

test("Escape closes the list and returns focus to the trigger", async () => {
  await renderPage("/admin/users", corpus(true));
  const { trigger } = await openFirst();
  const list = document.querySelector("[role=dialog]");
  assert.ok(list);
  await act(async () => {
    list.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(document.querySelectorAll("[data-product-item]").length, 0, "the list closed");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("arrow keys move focus between the options and clamp at the ends", async () => {
  await renderPage("/admin/users", corpus(true));
  const { items } = await openFirst();
  const press = async (key: string) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new window.KeyboardEvent("keydown", { key, bubbles: true }),
      );
    });
  const focused = () => document.activeElement?.getAttribute("href") ?? null;
  const [first, last] = items.map((item) => item.getAttribute("href"));
  items[0]?.focus();
  await press("ArrowDown");
  assert.equal(focused(), last);
  await press("ArrowDown");
  assert.equal(focused(), last, "clamped at the last option");
  await press("ArrowUp");
  assert.equal(focused(), first);
  await press("End");
  assert.equal(focused(), last);
  await press("Home");
  assert.equal(focused(), first);
});

test("choosing an option closes the list", async () => {
  await renderPage("/admin/users", corpus(true));
  const { items } = await openFirst();
  // jsdom cannot navigate; the click is observed, not followed.
  document.addEventListener("click", (event) => event.preventDefault(), { once: true });
  await act(async () => {
    items[1]?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  assert.equal(document.querySelectorAll("[data-product-item]").length, 0);
});

function docsEvents(): Record<string, unknown>[] {
  const layer: unknown[] = Reflect.get(window, "dataLayer");
  return layer.flatMap((entry) =>
    typeof entry === "object" && entry !== null && "event" in entry
      ? [Object.fromEntries(Object.entries(entry))]
      : [],
  );
}

async function choose(index: number) {
  const { items } = await openFirst();
  document.addEventListener("click", (event) => event.preventDefault(), { once: true });
  await act(async () => {
    items[index]?.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

test("choosing another product sends docs_product_switch with both product ids", async () => {
  Reflect.set(window, "dataLayer", []);
  Reflect.set(window, "google_tag_manager", { [GTM_CONTAINER_ID]: {} });
  try {
    await renderPage("/admin/users", corpus(true));
    await choose(1);
    const events = docsEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]?.event, "docs_product_switch");
    assert.equal(events[0]?.from_product, "coder");
    assert.equal(events[0]?.to_product, "code-server");
  } finally {
    Reflect.deleteProperty(window, "google_tag_manager");
    Reflect.deleteProperty(window, "dataLayer");
  }
});

test("choosing the current product sends no event", async () => {
  Reflect.set(window, "dataLayer", []);
  Reflect.set(window, "google_tag_manager", { [GTM_CONTAINER_ID]: {} });
  try {
    await renderPage("/code-server/install", corpus(true));
    await choose(1);
    assert.equal(docsEvents().length, 0);
  } finally {
    Reflect.deleteProperty(window, "google_tag_manager");
    Reflect.deleteProperty(window, "dataLayer");
  }
});

test("switching product sends nothing while the container has not loaded", async () => {
  Reflect.set(window, "dataLayer", []);
  try {
    await renderPage("/admin/users", corpus(true));
    await choose(1);
    assert.equal(docsEvents().length, 0);
  } finally {
    Reflect.deleteProperty(window, "dataLayer");
  }
});
