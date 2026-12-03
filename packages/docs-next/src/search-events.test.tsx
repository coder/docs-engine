import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GTM_CONTAINER_ID } from "@coder/docs-config/client";
import { FrameworkProvider } from "fumadocs-core/framework";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { type ComponentType, act, createElement, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import HybridSearchDialog from "./hybrid-search.js";
import DocsSearchDialog from "./search-dialog.js";
import { createDocsSearchRoute } from "./search.js";
import type { DocsPageData } from "./types.js";

const API = "/events/api/search";
const dialogs: [
  string,
  ComponentType<{ api: string; open: boolean; onOpenChange: (open: boolean) => void }>,
][] = [
  ["hybrid dialog", HybridSearchDialog],
  ["keyword dialog", DocsSearchDialog],
];

async function index(): Promise<string> {
  const files: VirtualFile<{
    pageData: DocsPageData & { structuredData: unknown };
    metaData: MetaData;
  }>[] = [
    {
      type: "page",
      path: "install.md",
      data: {
        title: "Install Coder",
        body: () => createElement("p"),
        toc: [],
        structuredData: { headings: [], contents: [{ heading: undefined, content: "install" }] },
      },
    },
  ];
  const route = createDocsSearchRoute(loader({ baseUrl: "/", source: { files } }) as never);
  return await (await route.GET()).text();
}

const realFetch = globalThis.fetch;
const warn = console.warn;
let container: HTMLElement;
let root: Root;
let body: string;

beforeEach(async () => {
  body = await index();
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const { pathname } = new URL(String(input), document.baseURI);
    return pathname === API ? new Response(body) : new Response(null, { status: 404 });
  }) as typeof fetch;
  console.warn = () => {};
  Reflect.set(window, "dataLayer", []);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  console.warn = warn;
  Reflect.deleteProperty(window, "google_tag_manager");
  Reflect.deleteProperty(window, "dataLayer");
  await act(async () => root.unmount());
  container.remove();
});

function loadContainer() {
  Reflect.set(window, "google_tag_manager", { [GTM_CONTAINER_ID]: {} });
}

function docsEvents(): Record<string, unknown>[] {
  const layer: unknown[] = Reflect.get(window, "dataLayer");
  return layer.flatMap((entry) =>
    typeof entry === "object" && entry !== null && "event" in entry
      ? [Object.fromEntries(Object.entries(entry))]
      : [],
  );
}

async function mount(Dialog: (typeof dialogs)[number][1], pathname = "/") {
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button
          type="button"
          data-testid="reopen"
          aria-label="Reopen"
          onClick={() => setOpen(true)}
        />
        <Dialog api={API} open={open} onOpenChange={setOpen} />
      </>
    );
  }
  await act(async () => {
    root.render(
      <FrameworkProvider
        usePathname={() => pathname}
        useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
        useParams={() => ({})}
      >
        <Harness />
      </FrameworkProvider>,
    );
  });
}

const options = () => document.querySelectorAll('[role="dialog"] [role="option"]');

const POLL_MS = 20;
const SETTLED_MS = 240;

async function type(text: string) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input, "expected the search input to render");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const markup = () => document.querySelector('[role="dialog"]')?.innerHTML ?? "";
  let last = markup();
  let stableFor = 0;
  for (let waited = 0; waited < 5000 && stableFor < SETTLED_MS; waited += POLL_MS) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    });
    const now = markup();
    stableFor = now === last ? stableFor + POLL_MS : 0;
    last = now;
  }
  assert.ok(stableFor >= SETTLED_MS, `the dialog never settled after typing "${text}"`);
}

async function close() {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(document.querySelector('[role="dialog"]'), null, "the dialog closed");
}

for (const [name, Dialog] of dialogs) {
  test(`${name}: one docs_search event per session, sent when the dialog closes`, async () => {
    loadContainer();
    await mount(Dialog);
    await type("in");
    await type("inst");
    await type("install");
    assert.equal(docsEvents().length, 0, "nothing is sent while the reader types");
    await close();
    const events = docsEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]?.event, "docs_search");
    assert.equal(events[0]?.search_term, "install");
    assert.equal(events[0]?.results_count, 2);
    assert.equal(events[0]?.product, "coder");
    assert.equal(events[0]?.result_opened, false);
    assert.deepEqual(Object.keys(events[0] ?? {}).toSorted(), [
      "event",
      "product",
      "result_opened",
      "results_count",
      "search_term",
    ]);
  });

  test(`${name}: the event names the product the reader searched in`, async () => {
    loadContainer();
    await mount(Dialog, "/code-server/install");
    await type("install");
    await close();
    assert.equal(docsEvents()[0]?.product, "code-server");
  });

  test(`${name}: choosing a result sends result_opened true, and no result URL`, async () => {
    loadContainer();
    await mount(Dialog);
    await type("install");
    const first = options()[0];
    assert.ok(first, "expected a result");
    await act(async () => {
      first.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    const events = docsEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]?.result_opened, true);
    assert.equal(events[0]?.product, "coder");
    assert.equal(
      Object.values(events[0] ?? {}).some((v) => String(v).includes("/install")),
      false,
    );
  });

  test(`${name}: the term is collapsed, trimmed and capped at 100 characters`, async () => {
    loadContainer();
    await mount(Dialog);
    await type(`  ${"ab  cd ".repeat(40)}  `);
    await close();
    const term = docsEvents()[0]?.search_term;
    assert.equal(typeof term, "string");
    assert.equal(String(term).length, 100);
    assert.equal(String(term).includes("  "), false);
    assert.equal(String(term).startsWith("ab cd ab cd"), true);
    assert.equal(docsEvents()[0]?.results_count, 0);
  });

  test(`${name}: emails and long token-like runs never reach the data layer`, async () => {
    loadContainer();
    await mount(Dialog);
    const apiKey = "abcd123456-0123456789abcdefABCDEF";
    const oauthSecret = "coder_abcdefghij_aB3dE5fG7hJ9kL1mN2pQ4rS6tU8v";
    await type(`mail me@example.com ${apiKey} ${oauthSecret} ${"a1b2c3d4".repeat(5)} install`);
    await close();
    assert.equal(
      docsEvents()[0]?.search_term,
      "mail [redacted] [redacted] [redacted] [redacted] install",
    );
  });

  test(`${name}: Terraform resource and environment variable names are kept`, async () => {
    loadContainer();
    await mount(Dialog);
    await type("coder_workspace_preset CODER_OIDC_IGNORE_EMAIL_VERIFIED CODER_ACCESS_URL");
    await close();
    assert.equal(
      docsEvents()[0]?.search_term,
      "coder_workspace_preset CODER_OIDC_IGNORE_EMAIL_VERIFIED CODER_ACCESS_URL",
    );
  });

  test(`${name}: a query under two characters, or none, sends nothing`, async () => {
    loadContainer();
    await mount(Dialog);
    await close();
    assert.equal(docsEvents().length, 0, "no query");
    await act(async () => {
      document.querySelector<HTMLElement>('[data-testid="reopen"]')?.click();
    });
    await type(" a ");
    await close();
    assert.equal(docsEvents().length, 0, "one character");
  });

  test(`${name}: reopening and closing without a new query sends nothing more`, async () => {
    loadContainer();
    await mount(Dialog);
    await type("install");
    await close();
    await act(async () => {
      document.querySelector<HTMLElement>('[data-testid="reopen"]')?.click();
    });
    await close();
    assert.equal(docsEvents().length, 1);
  });

  test(`${name}: nothing is sent while the container has not loaded`, async () => {
    await mount(Dialog);
    await type("install");
    await close();
    assert.equal(docsEvents().length, 0);
    assert.equal((Reflect.get(window, "dataLayer") as unknown[]).length, 0);
  });
}
