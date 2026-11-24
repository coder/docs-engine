import assert from "node:assert/strict";
import { type TestContext, afterEach, test } from "node:test";
import type { SortedResult } from "fumadocs-core/search";
import { FrameworkProvider } from "fumadocs-core/framework";
import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { stubHockeyStack } from "../test/hockeystack.js";
import { CORPUS_PARAGRAPHS, FORBIDDEN_ELEMENTS } from "../test/search-xss.js";
import HybridSearchDialog, { hybridSearchClient, preloadSemanticIndex } from "./hybrid-search.js";
import { SEARCH_GOAL_DELAY_MS } from "./search-analytics.js";
import { createDocsSearchRoute } from "./search.js";
import type { DocsPageData } from "./types.js";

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

async function typeInto(t: TestContext, terms: string[], closeAfterTyping = false) {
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
  const render = (open: boolean) =>
    act(async () => {
      root.render(
        <FrameworkProvider
          usePathname={() => "/"}
          useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
          useParams={() => ({})}
        >
          <HybridSearchDialog open={open} onOpenChange={() => {}} />
        </FrameworkProvider>,
      );
    });
  await render(true);
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input, "expected the search input to render");
  for (const value of terms) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  if (closeAfterTyping) await render(false);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, SEARCH_GOAL_DELAY_MS + 100));
  });
}

test("the hybrid dialog sends one HockeyStack goal for a settled search that has results", async (t) => {
  const goals = stubHockeyStack(t);
  await typeInto(t, ["w", "work", "workspace"]);
  assert.deepEqual(goals, [["Docs Search", { search_term: "workspace" }]]);
});

test("the hybrid dialog sends no goal for a search with no results", async (t) => {
  const goals = stubHockeyStack(t);
  await typeInto(t, ["qzxqzx"]);
  assert.deepEqual(goals, []);
});

test("the hybrid dialog sends no goal for a search dismissed before the delay ends", async (t) => {
  const goals = stubHockeyStack(t);
  await typeInto(t, ["workspace"], true);
  assert.deepEqual(goals, []);
});
