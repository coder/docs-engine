import { create, load, insertMultiple, search, getByID } from 'zbsearch';
import { DIMENSIONS, SITE_BASE } from './config.mjs';
import { plainText } from './chunks.mjs';

export function loadBaseline(raw) {
  const db = create({ schema: { _: 'string' } });
  load(db, raw);
  return db;
}
export function loadVectors(chunks, bytes) {
  if (bytes.byteLength !== chunks.length * DIMENSIONS * 4) throw new Error('Vector file does not match chunks');
  const db = create({ schema: { page_id: 'string', embedding: `vector[${DIMENSIONS}]` }, sort: { enabled: false } });
  const view = new DataView(bytes);
  insertMultiple(db, chunks.map((c, row) => {
    const embedding = Array.from({ length: DIMENSIONS }, (_, j) => view.getFloat32((row * DIMENSIONS + j) * 4, true));
    return { ...c, embedding };
  }));
  return db;
}

// Mirrors Fumadocs 16.15.11 searchAdvanced's defaults and 60 displayed-row limit.
// Return page-level results so a long page cannot fill every comparison slot.
export async function keywordSearch(db, query) {
  if (!query.trim()) return [];
  const result = await search(db, { term: query, mode: 'fulltext', limit: 60,
    properties: ['content'], where: {}, groupBy: { properties: ['page_id'], maxResult: 8 } });
  const pages = [];
  let displayedRows = 0;
  for (const group of result.groups ?? []) {
    if (displayedRows >= 60) break;
    const page = getByID(db, group.values[0]);
    if (!page) continue;
    displayedRows++;
    const visible = [];
    for (const hit of group.result) {
      if (displayedRows >= 60) break;
      if (hit.document.type === 'page') continue;
      visible.push(hit);
      displayedRows++;
    }
    const best = visible.find(h => h.document.type === 'text') ?? visible[0];
    pages.push({ page_id: page.id, title: plainText(page.content),
      url: best?.document.url ?? page.url, content: plainText(best?.document.content ?? page.content),
      score: group.result[0]?.score ?? 0 });
  }
  return pages;
}
export async function vectorSearch(db, vector) {
  const result = await search(db, { mode: 'vector', vector: { property: 'embedding', value: vector },
    similarity: 0, limit: 0, groupBy: { properties: ['page_id'], maxResult: 1 } });
  return (result.groups ?? []).slice(0, 30).map(group => {
    const hit = group.result[0];
    const { embedding, ...document } = hit.document;
    return { ...document, score: hit.score };
  });
}
export function fuse(keyword, semantic, k = 60) {
  const pages = new Map();
  for (const [kind, list] of [['keyword', keyword], ['semantic', semantic]]) {
    list.slice(0, 30).forEach((result, i) => {
      const previous = pages.get(result.page_id);
      const combined = previous ?? { ...result, score: 0 };
      combined.score += 1 / (k + i + 1);
      combined[`${kind}Rank`] = i + 1;
      // Semantic excerpt explains the meaning match; preserve keyword-only entries.
      if (kind === 'semantic') { combined.content = result.content; combined.url = result.url; }
      pages.set(result.page_id, combined);
    });
  }
  return [...pages.values()].sort((a, b) => b.score - a.score || a.page_id.localeCompare(b.page_id));
}
export function resultUrl(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('Invalid documentation URL');
  const url = new URL(`${SITE_BASE}${path}`);
  if (url.origin !== 'https://coder.com' || !url.pathname.startsWith('/beta-docs/')) throw new Error('URL outside docs');
  return url.href;
}
