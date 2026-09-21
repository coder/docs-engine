import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkSections, sectionsFromExport } from "./chunks.mjs";

function tokenizer() {
  const vocabulary = [""];
  return {
    encode(text) {
      return text.trim().split(/\s+/).filter(Boolean).map((word) => {
        let id = vocabulary.indexOf(word);
        if (id < 0) id = vocabulary.push(word) - 1;
        return id;
      });
    },
    decode(ids) { return ids.map((id) => vocabulary[id]).join(" "); },
  };
}

test("heading anchors and original snippets survive while executable/network URLs are excluded", () => {
  const page = { id: "/admin", page_id: "/admin", type: "page", content: "Admin", url: "/admin", breadcrumbs: ["Docs", "Manage"] };
  const raw = { type: "advanced", docs: { docs: {
    page,
    heading: { ...page, type: "heading", content: "OIDC Setup", url: "/admin#oidc" },
    text: { ...page, type: "text", content: "Set `CODER_OIDC_ISSUER_URL` to your IdP.", url: "/admin#oidc" },
    unsafe: { ...page, type: "text", content: "unsafe", url: "javascript:alert(1)" },
    remote: { ...page, type: "text", content: "remote", url: "//evil.test/" },
    backslash: { ...page, type: "text", content: "remote", url: "/\\evil.test/" },
  } } };
  const chunks = chunkSections(sectionsFromExport(raw), tokenizer());
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].url, "/admin#oidc");
  assert.equal(chunks[1].page_id, "/admin");
  assert.equal(chunks[1].heading, "OIDC Setup");
  assert.deepEqual(chunks[1].breadcrumbs, ["Docs", "Manage"]);
  assert.match(chunks[1].content, /CODER_OIDC_ISSUER_URL/);
  assert.ok(chunks[1].embeddingText.startsWith("Admin > OIDC Setup"));
  assert.throws(() => sectionsFromExport({ type: "simple", docs: [] }), /advanced static search/);
});

test("long sections overlap within the model limit and keep their title on every chunk", () => {
  const words = Array.from({ length: 600 }, (_, i) => `term${i}`);
  const t = tokenizer();
  const section = { page_id: "/gateway", title: "AI Gateway", heading: "Claude Code", url: "/gateway#claude", breadcrumbs: ["Docs", "AI"], paragraphs: [words.join(" ")] };
  const chunks = chunkSections([section], t);
  assert.ok(chunks.length > 2);
  assert.equal(new Set(chunks.map((chunk) => chunk.id)).size, chunks.length);
  for (const chunk of chunks) {
    assert.ok(chunk.embeddingText.startsWith("AI Gateway > Claude Code"));
    assert.ok(t.encode(chunk.embeddingText).length <= 256);
  }
  const first = new Set(chunks[0].content.split(" "));
  assert.ok(chunks[1].content.split(" ").filter((word) => first.has(word)).length >= 32);
  assert.match(chunks.at(-1).content, /term599/);
});
