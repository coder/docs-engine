import assert from "node:assert/strict";
import test from "node:test";
import type { SortedResult } from "fumadocs-core/search";
import golden from "./semantic-search.golden.json" with { type: "json" };
import {
  createEmbeddingModel,
  createCorpusEmbeddingModel,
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

test("vectorSearch ranks matching sections, including multiple sections from the same page", () => {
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
      { page: 0, url: "/a#agent", heading: "Agent" },
    ],
  };
  const vectors = Int8Array.from([127, 0, 10, 120, 90, 90, 100, 70]);
  assert.deepEqual(
    vectorSearch("daemon", { meta, model, vectors }).map((section) => section.url),
    ["/a#daemon", "/b", "/a#agent"],
  );
  assert.deepEqual(vectorSearch("unknown", { meta, model, vectors }), []);
});

test("fuseResults keeps the leading search sources and distinct keyword matches with their highlights", () => {
  const keyword: SortedResult[] = [
    { id: "/k", type: "page", url: "/k", content: "Keyword only" },
    { id: "k1", type: "text", url: "/k#x", content: "match" },
    { id: "k2", type: "text", url: "/k#y", content: "match 2" },
    { id: "k3", type: "text", url: "/k#z", content: "match 3" },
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
      ["text", "/k#x", "match"],
      ["text", "/k#y", "match 2"],
      ["text", "/k#z", "match 3"],
      ["page", "/mid", "Vector second"],
      ["page", "/both", "Both"],
      ["heading", "/both#y", "Why"],
      ["page", "/kw2", "Keyword second"],
    ],
  );
});

test("vectorSearch can return all 30 strongest sections from one page", () => {
  const model = createEmbeddingModel(["agent"], Int8Array.from([127]), 1);
  const sections = Array.from({ length: 34 }, (_, i) => ({
    page: 0,
    url: `/agents#section-${i}`,
    heading: `Section ${i}`,
  }));
  const meta = {
    format: 1 as const,
    model: "test",
    dims: 1,
    tokens: "",
    vectors: "",
    vocab: ["agent"],
    pages: [{ url: "/agents", title: "Agents" }],
    sections,
  };
  assert.deepEqual(
    vectorSearch("agent", { meta, model, vectors: Int8Array.from(sections, (_, i) => i - 1) }),
    sections.slice(4).reverse(),
  );
});

test("vectorSearch keeps page coverage when one long page has many strong section matches", () => {
  const model = createEmbeddingModel(["agent"], Int8Array.from([127]), 1);
  const pages = Array.from({ length: 31 }, (_, i) => ({ url: `/page-${i}`, title: `Page ${i}` }));
  const sections = [
    ...Array.from({ length: 32 }, (_, i) => ({ page: 0, url: `/page-0#section-${i}` })),
    ...pages.slice(1).map((page, i) => ({ page: i + 1, url: page.url })),
  ];
  const meta = {
    format: 1 as const,
    model: "test",
    dims: 1,
    tokens: "",
    vectors: "",
    vocab: ["agent"],
    pages,
    sections,
  };
  const result = vectorSearch("agent", {
    meta,
    model,
    vectors: Int8Array.from(sections, (_, i) => 127 - i),
  });
  assert.deepEqual(result.slice(0, 30), sections.slice(0, 30));
  assert.deepEqual(
    [...new Set(result.map((section) => section.page))],
    pages.slice(0, 30).map((_, i) => i),
  );
  assert.equal(result.length, 59);
});

test("fuseResults groups all semantic sections and deduplicates only overlapping section URLs", () => {
  const url = "/beta-docs/@v2.38.1/admin/networking/port-forwarding";
  const keyword: SortedResult[] = [
    { id: url, type: "page", url, content: "<mark>Port</mark> forwarding" },
    { id: "ssh", type: "heading", url: `${url}#ssh`, content: "<mark>SSH</mark>" },
    {
      id: "protocol",
      type: "heading",
      url: `${url}#configure-port-protocol`,
      content: "Configure <mark>port</mark> protocol",
    },
    {
      id: "sharing",
      type: "heading",
      url: `${url}#configure-maximum-port-sharing-level`,
      content: "Configure maximum <mark>port</mark> sharing level",
    },
  ];
  const pages = [
    { url, title: "Port forwarding" },
    { url: "/other", title: "Other" },
  ];
  const vector = [
    {
      page: 0,
      url: `${url}#the-coder-port-forward-command`,
      heading: "The coder port-forward command",
    },
    { page: 1, url: "/other#ssh", heading: "SSH" },
    { page: 0, url: `${url}#ssh`, heading: "SSH" },
    { page: 0, url: `${url}#dashboard`, heading: "Dashboard" },
    { page: 0, url: `${url}#dashboard`, heading: "Dashboard" },
    { page: 0, url },
  ];
  const result = fuseResults("port forwarding", keyword, vector, pages);
  assert.deepEqual(
    result.map((item) => item.url),
    [
      url,
      `${url}#ssh`,
      `${url}#configure-port-protocol`,
      `${url}#configure-maximum-port-sharing-level`,
      `${url}#the-coder-port-forward-command`,
      `${url}#dashboard`,
      "/other",
      "/other#ssh",
    ],
  );
  assert.deepEqual(
    result.filter((item) => keyword.some((hit) => hit.id === item.id)),
    keyword,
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
  assert.deepEqual(order("--wildcard-access-url").slice(0, 5), ["/k1", "/k2", "/k3", "/v0", "/v1"]);
  // No hit quotes the query, so the vectors keep the lead: keyword #2 and #3 follow the vector list.
  assert.deepEqual(order("wildcard access url").slice(0, 3), ["/v0", "/k1", "/v1"]);
});

test("exact section matches precede a semantic page and its weaker sibling headings", () => {
  const lifecycle = "/user-guides/workspace-lifecycle";
  const cli = "/reference/cli";
  const keyword: SortedResult[] = [
    { id: cli, type: "page", url: cli, content: "Command Line" },
    { id: "create", type: "text", url: `${cli}#subcommands`, content: "Create a workspace" },
    {
      id: "delete",
      type: "text",
      url: `${cli}#subcommands`,
      content: "<mark>Delete</mark> <mark>a</mark> <mark>workspace</mark>",
    },
  ];
  const vector = [
    { page: 0, url: `${lifecycle}#delete-workspaces`, heading: "Delete workspaces" },
    { page: 0, url: `${lifecycle}#next-steps`, heading: "Next steps" },
  ];
  const result = fuseResults("delete a workspace", keyword, vector, [
    { url: lifecycle, title: "Workspace lifecycle" },
  ]);
  assert.deepEqual(result.slice(0, 2), [keyword[0], keyword[2]]);
  assert.equal(result.filter((item) => item.url === `${cli}#subcommands`).length, 1);
  assert.deepEqual(
    result.slice(3).map((item) => item.url),
    vector.map((item) => item.url),
  );
});

test("section evidence is fused by anchor, without boosting a different section on that page", () => {
  const keyword: SortedResult[] = [
    { id: "/a", type: "page", url: "/a", content: "A" },
    { id: "a1", type: "heading", url: "/a#keyword", content: "Keyword" },
    { id: "a2", type: "heading", url: "/a#both", content: "Both" },
    { id: "a3", type: "heading", url: "/a#last", content: "Last" },
  ];
  const vector = [
    { page: 0, url: "/a#semantic", heading: "Semantic" },
    { page: 0, url: "/a#both", heading: "Both" },
  ];
  const result = fuseResults("related concept", keyword, vector, [{ url: "/a", title: "A" }]);
  assert.deepEqual(
    result.map((item) => item.url),
    ["/a", "/a#both", "/a#semantic", "/a#keyword", "/a#last"],
  );
});

test("an exact page title precedes a loosely related semantic page even when it has child matches", () => {
  const keyword: SortedResult[] = [
    { id: "/nat", type: "page", url: "/nat", content: "STUN and NAT" },
    { id: "/stun", type: "page", url: "/stun", content: "<mark>STUN</mark>" },
    { id: "stun1", type: "heading", url: "/stun#overview", content: "Overview" },
  ];
  const result = fuseResults(
    "STUN",
    keyword,
    [{ page: 0, url: "/networking" }],
    [{ url: "/networking", title: "Networking" }],
  );
  assert.equal(result[0]?.url, "/stun");
});

test("page titles matching all query words precede exact headings without matching word fragments", () => {
  const keyword: SortedResult[] = [
    { id: "/guide", type: "page", url: "/guide", content: "Guide" },
    { id: "heading", type: "heading", url: "/guide#stun", content: "STUN" },
    { id: "/stun", type: "page", url: "/stun", content: "<mark>STUN</mark> and NAT" },
  ];
  for (const query of ["STUN", "nat stun", "stu", "STUN missing", ""]) {
    const result = fuseResults(
      query,
      keyword,
      [{ page: 0, url: "/networking" }],
      [{ url: "/networking", title: "Networking" }],
    );
    assert.equal(result[0]?.url, ["STUN", "nat stun"].includes(query) ? "/stun" : "/networking");
  }
});

test("literal queries let agreement between sources outrank a keyword-only page", () => {
  const keyword: SortedResult[] = [
    { id: "/support", type: "page", url: "/support", content: "Support bundle" },
    {
      id: "files",
      type: "text",
      url: "/support#files",
      content: "Workspace files can contain tokens.",
    },
    { id: "/browser", type: "page", url: "/browser", content: "File Browser" },
  ];
  const result = fuseResults(
    "workspace files",
    keyword,
    [
      { page: 0, url: "/vscode#extensions", heading: "Add extensions to custom images" },
      { page: 1, url: "/browser" },
    ],
    [
      { url: "/vscode", title: "Visual Studio Code" },
      { url: "/browser", title: "File Browser" },
    ],
  );
  assert.deepEqual(
    result.filter((item) => item.type === "page").map((item) => item.url),
    ["/vscode", "/browser", "/support"],
  );
});

test("an exact escaped CLI heading precedes an exact snippet and the leading semantic page", () => {
  const keyword: SortedResult[] = [
    { id: "/guide", type: "page", url: "/guide", content: "Guide" },
    {
      id: "guide1",
      type: "text",
      url: "/guide#flag",
      content: "<mark>--wildcard-access-url</mark>",
    },
  ];
  const result = fuseResults(
    "--wildcard-access-url",
    keyword,
    [
      { page: 0, url: "/networking" },
      { page: 1, url: "/cli#flag", heading: "`\\--wildcard-access-url`" },
    ],
    [
      { url: "/networking", title: "Networking" },
      { url: "/cli", title: "CLI" },
    ],
  );
  assert.deepEqual(
    result.filter((item) => item.type === "page").map((item) => item.url),
    ["/cli", "/guide", "/networking"],
  );
});

test("corpus weights let a rare query term distinguish pages sharing a common topic", () => {
  const vocab = ["login", "expires", "logout"];
  const model = createEmbeddingModel(vocab, Int8Array.from([100, 0, 0, 50, 30, 30]), 2);
  const sections = [
    ...Array.from({ length: 10 }, (_, page) => ({ page, url: `/page-${page}`, text: "login" })),
    { page: 9, url: "/page-9#expiration", heading: "Expiration", text: "expires" },
  ];
  const meta = {
    format: 1 as const,
    model: "test",
    dims: 2,
    tokens: "",
    vectors: "",
    vocab,
    pages: sections.slice(0, 10).map((s) => ({ url: s.url, title: "Login" })),
    sections,
  };
  const weighted = createCorpusEmbeddingModel(sections, model);
  const results = vectorSearch("login expires", {
    meta,
    model: weighted,
    vectors: quantize(embedSections(sections, weighted)),
  });
  assert.equal(results[0]?.url, "/page-9#expiration");
  assert.deepEqual([...model.table], [100, 0, 0, 50, 30, 30]);
  assert.ok(embed("logout", weighted).some((value) => value !== 0));
});

test("corpus weights count each token once per page regardless of repetitions or section count", () => {
  const model = createEmbeddingModel(["login", "expires"], Int8Array.from([100, 0, 0, 50]), 2);
  const sections = [
    { page: 0, url: "/a", text: "login expires" },
    { page: 1, url: "/b", text: "login" },
  ];
  assert.deepEqual(
    createCorpusEmbeddingModel(sections, model).table,
    createCorpusEmbeddingModel(
      [...sections, { page: 0, url: "/a#extra", text: "login login expires expires" }],
      model,
    ).table,
  );
  assert.deepEqual(createCorpusEmbeddingModel([], model), model);
});
