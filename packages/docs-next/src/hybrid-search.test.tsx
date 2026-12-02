import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { SortedResult } from "fumadocs-core/search";
import { createSearchAPI } from "fumadocs-core/search/server";
import { act, createElement, useState } from "react";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { CORPUS_PARAGRAPHS, FORBIDDEN_ELEMENTS } from "../test/search-xss.js";
import { createDocsSearchRoute } from "./search.js";
import type { DocsPageData } from "./types.js";
import { createRoot } from "react-dom/client";
import HybridSearchDialog, { hybridSearchClient, preloadSemanticIndex } from "./hybrid-search.js";

const KEYWORD: SortedResult[] = [{ id: "/k", type: "page", url: "/k", content: "Keyword" }];
const keyword = { search: async () => KEYWORD };

const META = {
  format: 1,
  model: "test",
  dims: 2,
  tokens: "../../_next/static/semantic-search/tokens.i8",
  vectors: "../../_next/static/semantic-search/vectors.i8",
  vocab: ["[UNK]", "agent"],
  pages: [{ url: "/v", title: "Vector" }],
  sections: [{ page: 0, url: "/v" }],
};
const FILES: Record<string, BodyInit> = {
  "/api/search-semantic/meta.json": JSON.stringify(META),
  "/_next/static/semantic-search/tokens.i8": new Uint8Array([0, 0, 100, 0]),
  "/_next/static/semantic-search/vectors.i8": new Uint8Array([127, 0]),
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function serve(files: Record<string, BodyInit>) {
  const requested: string[] = [];
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const { pathname } = new URL(String(input), document.baseURI);
    requested.push(pathname);
    const body = files[pathname];
    return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
  }) as typeof fetch;
  return requested;
}

test("search answers with keyword results while the semantic index is missing, and retries it later", async () => {
  const requested = serve({});
  const warn = console.warn;
  console.warn = () => {};
  try {
    const client = hybridSearchClient("/missing/api/search", undefined, keyword);
    assert.deepEqual(await client.search("agent"), KEYWORD);
    assert.equal(await preloadSemanticIndex("/missing/api/search"), undefined);
    assert.deepEqual(await client.search("agent"), KEYWORD);
    await preloadSemanticIndex("/missing/api/search");
    assert.ok(requested.filter((path) => path.endsWith("meta.json")).length >= 2);
  } finally {
    console.warn = warn;
  }
});

test("without the semantic index, a query whose words share no record matches any word", async () => {
  serve({});
  const warn = console.warn;
  console.warn = () => {};
  try {
    const none = { search: async () => [] };
    const client = hybridSearchClient("/missing-any/api/search", undefined, none, keyword);
    assert.deepEqual(await client.search("why does my build fail"), KEYWORD);
  } finally {
    console.warn = warn;
  }
});

test("search fuses the semantic index, resolving its tables relative to meta.json, once it has loaded", async () => {
  const requested = serve(FILES);
  const client = hybridSearchClient("/api/search", undefined, keyword);
  assert.ok(await preloadSemanticIndex("/api/search"));
  assert.deepEqual(
    (await client.search("agent")).map((item) => item.url),
    ["/v", "/k"],
  );
  assert.deepEqual(requested.sort(), Object.keys(FILES).sort());
});

test("keyword retrieval requires the informative query words and preserves literal CLI terms", async () => {
  const api = "/precision/api/search";
  const keywordIndex = createSearchAPI("advanced", {
    indexes: [
      {
        id: "/browser",
        url: "/browser",
        title: "File Browser",
        structuredData: {
          headings: [],
          contents: [
            {
              heading: undefined,
              content: "Upload and download workspace files from your browser.",
            },
          ],
        },
      },
      {
        id: "/lifecycle",
        url: "/lifecycle",
        title: "Workspace lifecycle",
        structuredData: {
          headings: [],
          contents: [{ heading: undefined, content: "Start and stop a workspace." }],
        },
      },
      {
        id: "/jetbrains",
        url: "/jetbrains",
        title: "JetBrains",
        structuredData: {
          headings: [],
          contents: [
            { heading: undefined, content: "Connect JetBrains Gateway to your workspace." },
          ],
        },
      },
      {
        id: "/server",
        url: "/server",
        title: "Server",
        structuredData: {
          headings: [{ id: "flag", content: "--wildcard-access-url" }],
          contents: [],
        },
      },
      { id: "/flag", url: "/flag", title: "--in", structuredData: { headings: [], contents: [] } },
    ],
  });
  serve({
    [api]: await (await keywordIndex.staticGET()).text(),
    [`${api}-semantic/meta.json`]: JSON.stringify({ ...META, sections: [] }),
    "/precision/_next/static/semantic-search/tokens.i8": new Uint8Array([0, 0, 100, 0]),
    "/precision/_next/static/semantic-search/vectors.i8": new Uint8Array(),
  });
  await preloadSemanticIndex(api);
  const client = hybridSearchClient(api);
  const pages = async (query: string) =>
    (await client.search(query)).filter((item) => item.type === "page").map((item) => item.url);
  assert.deepEqual(await pages("workspace files"), ["/browser"]);
  assert.deepEqual(await pages("connect with JetBrains"), ["/jetbrains"]);
  assert.deepEqual(await pages("--wildcard-access-url"), ["/server"]);
  assert.deepEqual(await pages("--in"), ["/flag"]);
});

test("the hybrid dialog renders and navigates to multiple matches on the same page", async (t) => {
  const url = "/admin/networking/workspace-proxies";
  const headings = [
    { id: "deploy-the-proxy", content: "Deploy the proxy" },
    { id: "create-the-proxy", content: "Create the proxy" },
    { id: "select-a-proxy", content: "Select a proxy" },
  ];
  const api = "/sections/api/search";
  const keywordIndex = createSearchAPI("advanced", {
    indexes: [
      {
        id: url,
        url,
        title: "Workspace proxies",
        tag: "coder",
        structuredData: { headings, contents: [] },
      },
    ],
  });
  const sections = [
    { page: 0, url: `${url}#requirements`, heading: "Requirements" },
    { page: 0, url: `${url}#run-on-kubernetes`, heading: "Run on Kubernetes" },
  ];
  serve({
    [api]: await (await keywordIndex.staticGET()).text(),
    [`${api}-semantic/meta.json`]: JSON.stringify({
      ...META,
      vocab: ["[UNK]", "proxy"],
      pages: [{ url, title: "Workspace proxies" }],
      sections,
    }),
    "/sections/_next/static/semantic-search/tokens.i8": new Uint8Array([0, 0, 100, 0]),
    "/sections/_next/static/semantic-search/vectors.i8": new Uint8Array([127, 0, 120, 0]),
  });
  await preloadSemanticIndex(api);
  const pushed: string[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Dialog() {
    const [open, setOpen] = useState(true);
    return <HybridSearchDialog api={api} open={open} onOpenChange={setOpen} />;
  }
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(
      <FrameworkProvider
        usePathname={() => "/"}
        useParams={() => ({})}
        useRouter={() => ({
          push: (href) => {
            pushed.push(href);
          },
          refresh() {},
        })}
      >
        <Dialog />
      </FrameworkProvider>,
    );
  });
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "proxy");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await delay(150);
  });
  let options = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] [role="option"]'),
  ];
  assert.equal(options.length, 4);
  const more = options.find(
    (item) => item.textContent === "Show 3 more matches in Workspace proxies",
  );
  assert.ok(more);
  await act(async () => {
    more.dispatchEvent(new Event("pointermove", { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  assert.equal(pushed.length, 0);
  assert.ok(document.querySelector('[role="dialog"]'), "expanding must keep the dialog open");
  options = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] [role="option"]')];
  assert.equal(options.length, 6);
  assert.equal(input.getAttribute("aria-activedescendant"), options[3]?.id);
  assert.equal(
    document.querySelector('[role="dialog"] output')?.textContent,
    "Showing 3 more matches in Workspace proxies",
  );
  for (const heading of [
    ...headings,
    ...sections.map((section) => ({ id: section.url.split("#")[1], content: section.heading })),
  ]) {
    const option = options.find((item) => item.textContent === heading.content);
    assert.ok(option, `missing section: ${heading.content}`);
    assert.ok(option.id);
  }
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "proxy ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await delay(150);
  });
  options = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] [role="option"]')];
  assert.equal(options.length, 4, "a new query must collapse expanded groups");
  const moreAgain = options.find((item) => item.textContent?.includes("Show 3 more matches"));
  assert.ok(moreAgain);
  await act(async () => moreAgain.click());
  options = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] [role="option"]')];
  const expanded = options.find((item) => item.textContent === "Run on Kubernetes");
  assert.ok(expanded);
  await act(async () => expanded.click());
  assert.equal(pushed.at(-1), `${url}#run-on-kubernetes`);
  assert.equal(
    document.querySelector('[role="dialog"]'),
    null,
    "an expansion must not swallow a later close",
  );
});

async function corpusIndex(): Promise<string> {
  const files: VirtualFile<{
    pageData: DocsPageData & { structuredData: unknown };
    metaData: MetaData;
  }>[] = CORPUS_PARAGRAPHS.map((content, i) => ({
    type: "page",
    path: `guide-${i}.md`,
    data: {
      title: `Guide ${i}`,
      body: () => createElement("p"),
      toc: [],
      structuredData: { headings: [], contents: [{ heading: undefined, content }] },
    },
  }));
  const route = createDocsSearchRoute(loader({ baseUrl: "/", source: { files } }) as never);
  return await (await route.GET()).text();
}

test("the hybrid dialog renders corpus-shaped hits as text", async (t) => {
  serve({ "/api/search": await corpusIndex() });
  const warn = console.warn;
  console.warn = () => {};
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    console.warn = warn;
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(
      <FrameworkProvider
        usePathname={() => "/"}
        useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
        useParams={() => ({})}
      >
        <HybridSearchDialog open onOpenChange={() => {}} />
      </FrameworkProvider>,
    );
  });
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input, "expected the search input to render");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "workspace",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const hits = () => document.querySelectorAll('[role="dialog"] [role="option"]').length;
  for (let i = 0; i < 40 && hits() < CORPUS_PARAGRAPHS.length * 2; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(
    hits(),
    CORPUS_PARAGRAPHS.length * 2,
    "expected a page and a text hit per paragraph",
  );
  assert.equal(dialog?.querySelector(FORBIDDEN_ELEMENTS), null);
  assert.equal(document.head.querySelector("meta[http-equiv]"), null);
});

async function productsIndex(): Promise<string> {
  const page = (path: string, title: string) => ({
    type: "page" as const,
    path,
    data: {
      title,
      body: () => createElement("p"),
      toc: [],
      structuredData: { headings: [], contents: [{ heading: undefined, content: "install" }] },
    },
  });
  const files: VirtualFile<{
    pageData: DocsPageData & { structuredData: unknown };
    metaData: MetaData;
  }>[] = [
    page("install.md", "Install Coder"),
    page("code-server/install.md", "Install code-server"),
  ];
  const route = createDocsSearchRoute(loader({ baseUrl: "/", source: { files } }) as never);
  return await (await route.GET()).text();
}

test("search keeps keyword and semantic hits to the product it is given", async () => {
  const from = "/scoped/api/search";
  serve({
    [from]: await productsIndex(),
    [`${from}-semantic/meta.json`]: JSON.stringify({
      ...META,
      tokens: "tokens.i8",
      vectors: "vectors.i8",
      vocab: ["[UNK]", "install"],
      pages: [
        { url: "/install", title: "Install Coder" },
        { url: "/code-server/install", title: "Install code-server" },
      ],
      sections: [
        { page: 0, url: "/install" },
        { page: 1, url: "/code-server/install" },
      ],
    }),
    [`${from}-semantic/tokens.i8`]: new Uint8Array([0, 0, 100, 0]),
    [`${from}-semantic/vectors.i8`]: new Uint8Array([127, 0, 127, 0]),
  });
  const pages = async (product: string) =>
    (await hybridSearchClient(from, product).search("install"))
      .filter((item) => item.type === "page")
      .map((item) => item.url);
  for (const semantic of [false, true]) {
    if (semantic) assert.ok(await preloadSemanticIndex(from));
    assert.deepEqual(await pages("code-server"), ["/code-server/install"], `semantic: ${semantic}`);
    assert.deepEqual(await pages("coder"), ["/install"], `semantic: ${semantic}`);
  }
});
