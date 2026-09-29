import assert from "node:assert/strict";
import test from "node:test";
import type { SortedResult } from "fumadocs-core/search";
import golden from "./semantic-search.golden.json" with { type: "json" };
import {
  createEmbeddingModel,
  embed,
  embedSections,
  fuseResults,
  hasExactMatch,
  quantize,
  sectionsFromExport,
  tokenize,
  vectorSearch,
} from "./semantic-search.js";

const VOCAB = ["[UNK]", "work", "##space", "agent", "daemon", "cafe", ",", "-", "ssh", "config"];
const ids = new Map(VOCAB.map((token, id) => [token, id]));

test("tokenize lowercases, strips accents, splits punctuation, and continues with ## pieces", () => {
  assert.deepEqual(tokenize("Workspace AGENT, Café", ids), [1, 2, 3, 6, 5]);
  assert.deepEqual(tokenize("ssh-config", ids), [8, 7, 9]);
});

test("tokenize matches the Hugging Face tokenizer's WordPiece pieces on the golden fixture", () => {
  // Greedy longest match over any vocabulary holding the reference pieces segments the same way.
  const vocab = [...new Set(golden.cases.flatMap((entry) => entry.tokens))];
  const pieceIds = new Map(vocab.map((token, id) => [token, id]));
  for (const { text, tokens } of golden.cases) {
    assert.deepEqual(
      tokenize(text, pieceIds).map((id) => vocab[id]),
      tokens,
      JSON.stringify(text),
    );
  }
});

test("tokenize drops a word it cannot segment completely", () => {
  assert.deepEqual(tokenize("workzz agent", ids), [3]);
});

test("embed returns the unit-length mean of the token rows", () => {
  // 2-d rows: "agent" points along x, "daemon" along y.
  const table = new Int8Array(VOCAB.length * 2);
  table.set([100, 0], 3 * 2);
  table.set([0, 100], 4 * 2);
  const model = createEmbeddingModel(VOCAB, table, 2);
  const vector = embed("agent daemon", model);
  assert.ok(Math.abs((vector[0] ?? 0) - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs((vector[1] ?? 0) - Math.SQRT1_2) < 1e-6);
  assert.deepEqual([...embed("nothing known", model)], [0, 0]);
  assert.throws(() => createEmbeddingModel(VOCAB, new Int8Array(3), 2), /size mismatch/);
});

test("embedSections adds each page's mean section vector to its sections", () => {
  const table = new Int8Array(VOCAB.length * 2);
  table.set([100, 0], 3 * 2);
  table.set([0, 100], 4 * 2);
  const model = createEmbeddingModel(VOCAB, table, 2);
  const matrix = embedSections(
    [
      { page: 0, url: "/a", text: "agent" },
      { page: 0, url: "/a#b", text: "agent" },
      { page: 1, url: "/c", text: "daemon" },
      { page: 1, url: "/c#d", text: "agent" },
    ],
    model,
  );
  const round = (values: Float32Array) => [...values].map((value) => Math.round(value * 1000));
  // Page 0 is all "agent", so its sections stay on x; page 1's "agent" section leans toward "daemon".
  assert.deepEqual(round(matrix.subarray(0, 4)), [1000, 0, 1000, 0]);
  assert.deepEqual(round(matrix.subarray(6, 8)), [924, 383]);
});

test("quantize maps the largest magnitude to ±127", () => {
  assert.deepEqual([...quantize(Float32Array.from([0.5, -1, 0.25]))], [64, -127, 32]);
});

const EXPORT = {
  type: "advanced",
  docs: {
    docs: {
      a: {
        id: "/agents",
        page_id: "/agents",
        type: "page",
        url: "/agents",
        content: "Agents",
        breadcrumbs: ["Docs", "Admin"],
      },
      b: { id: "b", page_id: "/agents", type: "text", url: "/agents", content: "Intro **text**." },
      c: {
        id: "c",
        page_id: "/agents",
        type: "heading",
        url: "/agents#daemon",
        content: "The `daemon`",
      },
      d: {
        id: "d",
        page_id: "/agents",
        type: "text",
        url: "/agents#daemon",
        content: "Runs [inside](/x) it.",
      },
      e: { id: "//evil", page_id: "//evil", type: "page", url: "//evil.example", content: "Evil" },
      f: { id: "f", page_id: "/agents", type: "text", url: "//evil.example", content: "Evil" },
    },
  },
};

test("sectionsFromExport groups records per heading, leads with title and heading, and drops network URLs", () => {
  const { pages, sections } = sectionsFromExport(EXPORT);
  assert.deepEqual(pages, [{ url: "/agents", title: "Agents", breadcrumbs: ["Docs", "Admin"] }]);
  assert.deepEqual(sections, [
    { page: 0, url: "/agents", text: "Agents > Admin\nIntro text." },
    {
      page: 0,
      url: "/agents#daemon",
      heading: "The daemon",
      text: "Agents > The daemon > Admin\nRuns inside it.",
    },
  ]);
  assert.throws(() => sectionsFromExport({ type: "simple" }), /advanced static search export/);
});

test("vectorSearch returns each page's best section, best pages first", () => {
  const table = new Int8Array(VOCAB.length * 2);
  table.set([100, 0], 3 * 2);
  table.set([0, 100], 4 * 2);
  const model = createEmbeddingModel(VOCAB, table, 2);
  const meta = {
    format: 1 as const,
    model: "test",
    dims: 2,
    tokens: "",
    vectors: "",
    vocab: VOCAB,
    pages: [
      { url: "/a", title: "A" },
      { url: "/b", title: "B" },
    ],
    sections: [
      { page: 0, url: "/a" },
      { page: 0, url: "/a#daemon", heading: "Daemon" },
      { page: 1, url: "/b" },
    ],
  };
  const vectors = Int8Array.from([127, 0, 10, 120, 90, 90]);
  assert.deepEqual(
    vectorSearch("daemon", { meta, model, vectors }).map((section) => section.url),
    ["/a#daemon", "/b"],
  );
});

test("fuseResults leads with the top vector page then the top keyword page, orders the rest by weighted reciprocal rank, links each page row to the page with its best section below, keeps keyword highlights (two per page), and appends keyword-only pages", () => {
  const keyword: SortedResult[] = [
    { id: "/k", type: "page", url: "/k", content: "Keyword only" },
    { id: "k1", type: "text", url: "/k#x", content: "<mark>match</mark>" },
    { id: "k2", type: "text", url: "/k#y", content: "<mark>match</mark> 2" },
    { id: "k3", type: "text", url: "/k#z", content: "<mark>match</mark> 3" },
    { id: "/both", type: "page", url: "/both", content: "Both" },
    { id: "/kw2", type: "page", url: "/kw2", content: "Keyword second" },
  ];
  const pages = [
    { url: "/both", title: "Both" },
    { url: "/v", title: "Vector only", breadcrumbs: ["Docs"] },
    { url: "/mid", title: "Vector second" },
  ];
  const vector = [
    { page: 1, url: "/v#h", heading: "Heading" },
    { page: 2, url: "/mid" },
    { page: 0, url: "/both#y", heading: "Why" },
  ];
  assert.deepEqual(
    fuseResults("unquoted query", keyword, vector, pages).map((item) => [
      item.type,
      item.url,
      item.content,
    ]),
    [
      ["page", "/v", "Vector only"],
      ["heading", "/v#h", "Heading"],
      ["page", "/k", "Keyword only"],
      ["text", "/k#x", "<mark>match</mark>"],
      ["text", "/k#y", "<mark>match</mark> 2"],
      ["page", "/both", "Both"],
      ["heading", "/both#y", "Why"],
      ["page", "/mid", "Vector second"],
      ["page", "/kw2", "Keyword second"],
    ],
  );
});

test("hasExactMatch finds the whole query in a keyword hit, ignoring case and highlights", () => {
  const keyword: SortedResult[] = [
    { id: "/a", type: "page", url: "/a", content: "Networking" },
    {
      id: "a1",
      type: "text",
      url: "/a#x",
      content: "Set <mark>--wildcard-access-url</mark> first",
    },
    {
      id: "a2",
      type: "text",
      url: "/a#y",
      content: "<mark>Port</mark> <mark>forwarding</mark> works",
    },
  ];
  for (const query of ["--wildcard-access-url", "port forwarding", " Port Forwarding "])
    assert.ok(hasExactMatch(query, keyword), query);
  for (const query of ["wildcard access url", "forwarding port", ""])
    assert.ok(!hasExactMatch(query, keyword), query);
});

test("fuseResults ranks every keyword hit for an exact match above a full list of vector-only pages", () => {
  const pages = Array.from({ length: 30 }, (_, i) => ({ url: `/v${i}`, title: `Vector ${i}` }));
  const vector = pages.map((page, i) => ({ page: i, url: page.url }));
  const keyword: SortedResult[] = ["/k1", "/k2", "/k3"].flatMap((url): SortedResult[] => [
    { id: url, type: "page", url, content: url },
    {
      id: `${url}#flag`,
      type: "text",
      url: `${url}#flag`,
      content: "<mark>--wildcard-access-url</mark>",
    },
  ]);
  const order = (query: string) =>
    fuseResults(query, keyword, vector, pages)
      .filter((item) => item.type === "page")
      .map((item) => item.url);
  assert.deepEqual(order("--wildcard-access-url").slice(0, 5), ["/v0", "/k1", "/k2", "/k3", "/v1"]);
  // No hit quotes the query, so the vectors keep the lead: keyword #2 and #3 follow the vector list.
  assert.deepEqual(order("wildcard access url").slice(0, 3), ["/v0", "/k1", "/v1"]);
});
