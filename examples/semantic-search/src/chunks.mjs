import { MAX_TOKENS, OVERLAP_TOKENS } from './config.mjs';

export function plainText(value = '') {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function sectionsFromExport(raw) {
  if (raw.type !== 'advanced' || !raw.docs?.docs) throw new Error('Unsupported search export');
  const records = Object.values(raw.docs.docs);
  const pages = new Map(records.filter(r => r.type === 'page').map(r => [r.id, r]));
  const sections = new Map();
  for (const record of records) {
    const page = pages.get(record.page_id);
    if (!page || typeof record.url !== 'string' || !record.url.startsWith('/') || record.url.startsWith('//')) continue;
    const key = `${record.page_id}\n${record.url}`;
    let section = sections.get(key);
    if (!section) {
      section = { page_id: page.id, title: plainText(page.content),
        breadcrumbs: (page.breadcrumbs ?? []).map(plainText), url: record.url, heading: '', paragraphs: [] };
      sections.set(key, section);
    }
    if (record.type === 'heading') section.heading = plainText(record.content);
    if (record.type === 'text' && record.content?.trim()) section.paragraphs.push(plainText(record.content));
  }
  return [...sections.values()];
}

export function chunkSections(sections, tokenizer) {
  const chunks = [];
  for (const section of sections) {
    const prefix = [...section.breadcrumbs.slice(1), section.title, section.heading].filter(Boolean).join(' > ');
    const prefixIds = tokenizer.encode(prefix, { add_special_tokens: false }).slice(0, 60);
    const prefixText = tokenizer.decode(prefixIds, { skip_special_tokens: true });
    const budget = MAX_TOKENS - prefixIds.length - 8;
    const text = [...new Set(section.paragraphs)].join('\n');
    const ids = tokenizer.encode(text, { add_special_tokens: false });
    for (let start = 0, part = 0; start < Math.max(ids.length, 1); start += budget - OVERLAP_TOKENS, part++) {
      const content = ids.length ? tokenizer.decode(ids.slice(start, start + budget), { skip_special_tokens: true }) : '';
      const embeddingText = `${prefixText}\n${content}`.trim();
      // Decoding and re-tokenizing can change boundaries: fail instead of silently truncating.
      if (tokenizer.encode(embeddingText).length > 256) throw new Error(`Token overflow: ${section.url}`);
      chunks.push({ id: `${section.url}::${part}`, page_id: section.page_id, title: section.title,
        url: section.url, heading: section.heading, content: content || section.title, embeddingText });
      if (start + budget >= ids.length) break;
    }
  }
  return chunks;
}
