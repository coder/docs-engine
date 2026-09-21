import { MAX_TOKENS, OVERLAP_TOKENS } from "../dist/config.js";

export function plainText(value = "") {
  return String(value).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, " ").replace(/\s+/g, " ").trim();
}

export function sectionsFromExport(raw) {
  if (raw?.type !== "advanced" || !raw.docs?.docs || typeof raw.docs.docs !== "object") {
    throw new Error("Expected the Fumadocs advanced static search export from api/search");
  }
  const records = Object.values(raw.docs.docs);
  const pages = new Map(records.filter((record) => record?.type === "page").map((record) => [record.id, record]));
  const sections = new Map();
  for (const record of records) {
    if (!record || !["page", "heading", "text"].includes(record.type)) continue;
    const page = pages.get(record.page_id);
    // URLs come from the export, never from corpus-authored executable code.
    // Keep search navigations relative to this origin; reject network URLs.
    if (!page || typeof record.url !== "string" || !record.url.startsWith("/") || /^\/[\\/]/.test(record.url)) continue;
    const key = `${record.page_id}\n${record.url}`;
    let section = sections.get(key);
    if (!section) {
      section = {
        page_id: page.id,
        title: plainText(page.content),
        breadcrumbs: (Array.isArray(page.breadcrumbs) ? page.breadcrumbs : []).map(plainText),
        url: record.url,
        heading: "",
        paragraphs: [],
      };
      sections.set(key, section);
    }
    if (record.type === "heading") section.heading = plainText(record.content);
    if (record.type === "text" && typeof record.content === "string" && record.content.trim()) {
      section.paragraphs.push(plainText(record.content));
    }
  }
  return [...sections.values()];
}

export function chunkSections(sections, tokenizer) {
  const chunks = [];
  for (const section of sections) {
    // Put the specific title and heading first, so even a deeply nested page
    // retains those useful signals for the typical one-to-three-word query.
    const prefix = [section.title, section.heading, ...section.breadcrumbs.slice(1)].filter(Boolean).join(" > ");
    const prefixIds = tokenizer.encode(prefix, { add_special_tokens: false }).slice(0, 60);
    const prefixText = tokenizer.decode(prefixIds, { skip_special_tokens: true });
    const budget = MAX_TOKENS - prefixIds.length - 8;
    const text = [...new Set(section.paragraphs)].join("\n");
    const ids = tokenizer.encode(text, { add_special_tokens: false });
    for (let start = 0, part = 0; start < Math.max(ids.length, 1); start += budget - OVERLAP_TOKENS, part++) {
      const body = ids.length ? tokenizer.decode(ids.slice(start, start + budget), { skip_special_tokens: true }) : "";
      const embeddingText = `${prefixText}\n${body}`.trim();
      // Decoding and re-tokenizing can change token boundaries. Refuse to
      // silently truncate the text represented by a published vector.
      if (tokenizer.encode(embeddingText).length > 256) throw new Error(`Search chunk token overflow: ${section.url}`);
      chunks.push({
        id: `${section.page_id}:${section.url}::${part}`,
        page_id: section.page_id,
        title: section.title,
        url: section.url,
        heading: section.heading,
        breadcrumbs: section.breadcrumbs,
        // Keep original casing/punctuation when the whole section fits.
        content: (ids.length <= budget ? text : body) || section.heading || section.title,
        embeddingText,
      });
      if (start + budget >= ids.length) break;
    }
  }
  return chunks;
}
