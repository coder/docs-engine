import assert from "node:assert/strict";
import test from "node:test";
import type { SortedResult } from "fumadocs-core/search";
import {
  createHybridSearchClient,
  plainSearchText,
  semanticManifestUrl,
  type HybridSearchResult,
} from "./hybrid-search-client.js";

interface SentMessage {
  type: string;
  id?: number;
  query?: string;
  searchUrl?: string;
  manifestUrl?: string;
}

class FakeWorker {
  onmessage: Worker["onmessage"] = null;
  onerror: Worker["onerror"] = null;
  messages: SentMessage[] = [];
  terminated = false;

  postMessage(message: unknown) {
    this.messages.push(message as SentMessage);
  }
  terminate() {
    this.terminated = true;
  }
  reply(message: unknown) {
    this.onmessage?.call(this as unknown as Worker, new MessageEvent("message", { data: message }));
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const page = (title: string): HybridSearchResult => ({
  pageId: title,
  title,
  url: `/ai-coder/${title}`,
  snippet: `${title} documentation`,
  score: 1,
});

function fixture() {
  const worker = new FakeWorker();
  const manifestRequests: string[] = [];
  const workerUrls: string[] = [];
  const client = createHybridSearchClient("/beta-docs/v2.34/api/search", {
    baseUrl: "https://coder.com/beta-docs/ai-coder",
    fetchManifest: async (input) => {
      manifestRequests.push(String(input));
      return Response.json({ format: 1, worker: "assets/abc123/search-worker.js" });
    },
    createWorker: (url) => {
      workerUrls.push(url.href);
      return worker;
    },
    keywordSearch: async () => [],
  });
  return { client, worker, manifestRequests, workerUrls };
}

test("native client is lazy, resolves versioned assets, and reuses its initialized worker", async (t) => {
  const { client, worker, manifestRequests, workerUrls } = fixture();
  t.after(() => client.dispose());
  assert.deepEqual(manifestRequests, []);
  client.start();
  client.start();
  await tick();
  assert.deepEqual(manifestRequests, [
    "https://coder.com/beta-docs/v2.34/api/search-semantic/manifest.json",
  ]);
  assert.deepEqual(workerUrls, [
    "https://coder.com/beta-docs/v2.34/api/search-semantic/assets/abc123/search-worker.js",
  ]);
  assert.deepEqual(worker.messages, [
    {
      type: "init",
      searchUrl: "https://coder.com/beta-docs/v2.34/api/search",
      manifestUrl: "https://coder.com/beta-docs/v2.34/api/search-semantic/manifest.json",
    },
  ]);
});

test("keyword results arrive during model loading and upgrade without another keystroke", async (t) => {
  const { client, worker } = fixture();
  t.after(() => client.dispose());
  client.start();
  client.search("claude");
  await tick();
  assert.equal(worker.messages.length, 1, "waits for the keyword index before querying");
  worker.reply({ type: "ready" });
  const keywordRequest = worker.messages.at(-1);
  assert.equal(keywordRequest?.query, "claude");
  worker.reply({
    type: "results",
    id: keywordRequest?.id,
    mode: "keyword",
    results: [page("keyword")],
  });
  assert.equal(client.getSnapshot().results?.[0]?.title, "keyword");
  assert.equal(client.getSnapshot().semanticStatus, "loading");
  assert.equal(client.getSnapshot().isLoading, false);

  worker.reply({ type: "semantic-ready" });
  const hybridRequest = worker.messages.at(-1);
  assert.equal(hybridRequest?.query, "claude");
  assert.notEqual(hybridRequest?.id, keywordRequest?.id);
  assert.equal(
    client.getSnapshot().results?.[0]?.title,
    "keyword",
    "keeps usable results while re-ranking",
  );
  worker.reply({
    type: "results",
    id: hybridRequest?.id,
    mode: "hybrid",
    results: [page("meaning")],
  });
  worker.reply({
    type: "results",
    id: hybridRequest?.id,
    mode: "keyword",
    results: [page("late-keyword")],
  });
  assert.equal(client.getSnapshot().results?.[0]?.title, "meaning");
  assert.equal(client.getSnapshot().mode, "hybrid");
  assert.equal(
    client.getSnapshot().results?.[0]?.url,
    "/ai-coder/meaning",
    "leaves basePath to Next",
  );
});

test("slow embeddings cannot replace a newer short query or repopulate a cleared input", async (t) => {
  const { client, worker } = fixture();
  t.after(() => client.dispose());
  client.start();
  await tick();
  worker.reply({ type: "ready" });
  client.search("claude");
  const first = worker.messages.at(-1)?.id;
  client.search("sso");
  const second = worker.messages.at(-1)?.id;
  worker.reply({ type: "results", id: second, mode: "hybrid", results: [page("sso")] });
  worker.reply({ type: "results", id: first, mode: "hybrid", results: [page("claude")] });
  assert.equal(client.getSnapshot().results?.[0]?.title, "sso");
  client.search("  ");
  worker.reply({ type: "results", id: second, mode: "hybrid", results: [page("sso")] });
  worker.reply({ type: "semantic-ready" });
  assert.equal(client.getSnapshot().results, null);
  assert.equal(client.getSnapshot().isLoading, false);
  assert.equal(worker.messages.at(-1)?.id, second, "does not embed an empty query");
});

test("a model failure preserves keyword results and subsequent searches", async (t) => {
  const { client, worker } = fixture();
  t.after(() => client.dispose());
  client.start();
  await tick();
  worker.reply({ type: "ready" });
  client.search("proxy");
  worker.reply({
    type: "results",
    id: worker.messages.at(-1)?.id,
    mode: "keyword",
    results: [page("proxy")],
  });
  worker.reply({ type: "error", scope: "semantic", message: "model blocked" });
  assert.equal(client.getSnapshot().semanticStatus, "unavailable");
  assert.equal(client.getSnapshot().results?.[0]?.title, "proxy");
  assert.equal(client.getSnapshot().error, undefined);
  client.search("sso");
  worker.reply({
    type: "results",
    id: worker.messages.at(-1)?.id,
    mode: "keyword",
    results: [page("sso")],
  });
  assert.equal(client.getSnapshot().results?.[0]?.title, "sso");
  assert.equal(worker.terminated, false);
});

test("a missing manifest automatically uses Fumadocs-compatible keyword results", async (t) => {
  let workerCreated = false;
  const client = createHybridSearchClient("/beta-docs/api/search", {
    baseUrl: "https://coder.com/",
    fetchManifest: async () => new Response(null, { status: 404 }),
    createWorker: () => {
      workerCreated = true;
      return new FakeWorker();
    },
    keywordSearch: async () => [
      {
        id: "cli",
        type: "page",
        content: "Coder <mark>CLI</mark>",
        url: "/cli",
        breadcrumbs: ["Docs", "Reference &amp; tools"],
      },
      { id: "cli-heading", type: "heading", content: "<mark>Login</mark>", url: "/cli#login" },
      { id: "cli-1", type: "text", content: "Use &lt;your-token&gt;", url: "/cli#login" },
    ],
  });
  t.after(() => client.dispose());
  client.start();
  client.search("cli");
  await tick();
  assert.equal(workerCreated, false);
  assert.equal(client.getSnapshot().semanticStatus, "unavailable");
  assert.deepEqual(client.getSnapshot().results, [
    {
      pageId: "cli",
      title: "Coder CLI",
      url: "/cli",
      snippet: "Login",
      score: 1,
      keywordRank: 1,
      pageUrl: "/cli",
      breadcrumbs: ["Docs", "Reference & tools"],
      matches: [
        { id: "cli-heading", type: "heading", content: "Login", url: "/cli#login" },
        { id: "cli-1", type: "text", content: "Use <your-token>", url: "/cli#login" },
      ],
    },
  ]);
});

test("worker construction failures recover through keyword search", async (t) => {
  const client = createHybridSearchClient("/api/search", {
    baseUrl: "https://coder.com/",
    fetchManifest: async () => Response.json({ format: 1, worker: "worker.js" }),
    createWorker: () => {
      throw new Error("CSP blocked worker");
    },
    keywordSearch: async () => [{ id: "sso", type: "page", content: "SSO", url: "/sso" }],
  });
  t.after(() => client.dispose());
  client.start();
  client.search("sso");
  await tick();
  assert.equal(client.getSnapshot().mode, "keyword");
  assert.equal(client.getSnapshot().results?.[0]?.title, "SSO");
  assert.equal(client.getSnapshot().isLoading, false);
});

test("browsers without Worker use keyword search without requesting semantic assets", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", { value: undefined, configurable: true });
  let manifestRequested = false;
  const client = createHybridSearchClient("/api/search", {
    fetchManifest: async () => {
      manifestRequested = true;
      throw new Error("must not fetch");
    },
    keywordSearch: async () => [{ id: "sso", type: "page", content: "SSO", url: "/sso" }],
  });
  t.after(() => {
    client.dispose();
    if (descriptor) Object.defineProperty(globalThis, "Worker", descriptor);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  client.start();
  client.search("sso");
  await tick();
  assert.equal(manifestRequested, false);
  assert.equal(client.getSnapshot().semanticStatus, "unavailable");
  assert.equal(client.getSnapshot().results?.[0]?.title, "SSO");
});

test("out-of-order fallback searches also preserve the current query", async (t) => {
  const pending = new Map<string, (items: SortedResult[]) => void>();
  const client = createHybridSearchClient("/api/search", {
    baseUrl: "https://coder.com/",
    fetchManifest: async () => new Response(null, { status: 404 }),
    createWorker: () => new FakeWorker(),
    keywordSearch: (query) => new Promise((resolve) => pending.set(query, resolve)),
  });
  t.after(() => client.dispose());
  client.start();
  await tick();
  client.search("claude");
  await tick();
  client.search("sso");
  await tick();
  pending.get("sso")?.([{ id: "sso", type: "page", content: "SSO", url: "/sso" }]);
  await tick();
  pending.get("claude")?.([{ id: "claude", type: "page", content: "Claude", url: "/claude" }]);
  await tick();
  assert.equal(client.getSnapshot().results?.[0]?.title, "SSO");
});

test("dispose aborts startup and the client can restart for React Strict Mode", async (t) => {
  const { client, worker, manifestRequests } = fixture();
  t.after(() => client.dispose());
  client.start();
  client.dispose();
  await tick();
  assert.equal(worker.messages.length, 0);
  client.start();
  await tick();
  assert.equal(manifestRequests.length, 2);
  assert.equal(worker.messages.length, 1);
});

test("semantic asset URLs ignore endpoint query strings and trailing slashes", () => {
  assert.equal(
    semanticManifestUrl(new URL("https://coder.com/beta-docs/api/search/?v=1#x")).href,
    "https://coder.com/beta-docs/api/search-semantic/manifest.json",
  );
});

test("plain search text retains placeholders and makes no HTML interpretation", () => {
  assert.equal(plainSearchText("<mark>login</mark> &lt;your-token&gt;"), "login <your-token>");
  assert.equal(
    plainSearchText("&lt;img src=x onerror=alert(1)&gt;"),
    "<img src=x onerror=alert(1)>",
  );
  assert.equal(plainSearchText("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
});
