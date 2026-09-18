import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionsFromExport, chunkSections } from '../src/chunks.mjs';
import { loadVectors, vectorSearch, fuse, resultUrl } from '../src/search.mjs';
import { DIMENSIONS } from '../src/config.mjs';

test('sections preserve source anchors without mixing unrelated headings or pages', () => {
  const docs = [
    { id: '/a', page_id: '/a', type: 'page', url: '/a', content: 'Page A' },
    { id: '/a-0', page_id: '/a', type: 'heading', url: '/a#one', content: 'One' },
    { id: '/a-1', page_id: '/a', type: 'heading', url: '/a#two', content: 'Two' },
    { id: '/a-2', page_id: '/a', type: 'text', url: '/a#one', content: 'First body' },
    { id: '/a-3', page_id: '/a', type: 'text', url: '/a#two', content: 'Second body' },
  ];
  const sections = sectionsFromExport({ type: 'advanced', docs: { docs } });
  assert.deepEqual(sections.find(s => s.url === '/a#one').paragraphs, ['First body']);
  assert.deepEqual(sections.find(s => s.url === '/a#two').paragraphs, ['Second body']);
  assert.equal(sections.find(s => s.url === '/a#one').heading, 'One');
});

test('empty heading bodies and long sections fit the token window with overlap', () => {
  const dictionary = new Map();
  const tokenizer = { encode(text) {
    return text.split(/\s+/).filter(Boolean).map(word => {
      if (!dictionary.has(word)) dictionary.set(word, dictionary.size + 1);
      return dictionary.get(word);
    });
  }, decode(ids) {
    if (!ids.length) throw new Error('Empty decode');
    const reversed = new Map([...dictionary].map(([word, id]) => [id, word]));
    return ids.map(id => reversed.get(id)).join(' ');
  } };
  const sections = [{ page_id: '/a', title: 'A', breadcrumbs: [], heading: 'Empty', url: '/a#empty', paragraphs: [] },
    { page_id: '/a', title: 'A', breadcrumbs: [], heading: 'Long', url: '/a#long', paragraphs: [Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ')] }];
  const chunks = chunkSections(sections, tokenizer);
  assert.ok(chunks.length > 3);
  for (const chunk of chunks) assert.ok(tokenizer.encode(chunk.embeddingText).length <= 240);
  const long = chunks.filter(c => c.url === '/a#long');
  assert.equal(long[0].content.split(' ').slice(-32).join(' '), long[1].content.split(' ').slice(0, 32).join(' '));
  assert.ok(long.at(-1).content.endsWith('word599'));
});

test('binary vectors retrieve nearest pages and group repeated sections', async () => {
  const chunks = [
    { id: 'a1', page_id: '/a', url: '/a#one', title: 'A', content: 'a' },
    { id: 'a2', page_id: '/a', url: '/a#two', title: 'A', content: 'a' },
    { id: 'b1', page_id: '/b', url: '/b', title: 'B', content: 'b' },
  ];
  const bytes = new ArrayBuffer(chunks.length * DIMENSIONS * 4);
  const view = new DataView(bytes);
  view.setFloat32(0, 1, true); view.setFloat32(DIMENSIONS * 4, 1, true); view.setFloat32((DIMENSIONS * 2 + 1) * 4, 1, true);
  const db = loadVectors(chunks, bytes);
  const query = Array(DIMENSIONS).fill(0); query[0] = 1;
  const results = await vectorSearch(db, query);
  assert.equal(results[0].page_id, '/a');
  assert.equal(results.filter(r => r.page_id === '/a').length, 1);
  assert.throws(() => loadVectors(chunks, new ArrayBuffer(4)), /does not match/);
});

test('rank fusion preserves keyword fallback and collapses shared pages', () => {
  const keyword = [{ page_id: '/a', title: 'A' }, { page_id: '/b', title: 'B' }];
  assert.deepEqual(fuse(keyword, []).map(r => r.page_id), ['/a', '/b']);
  const hybrid = fuse(keyword, [{ page_id: '/b', content: 'semantic excerpt', url: '/b#section' }]);
  assert.equal(hybrid[0].page_id, '/b'); assert.equal(hybrid.length, 2);
  assert.equal(hybrid[0].url, '/b#section');
});

test('plain links stay inside the Coder docs base and preserve headings', () => {
  assert.equal(resultUrl('/ai-coder/ai-gateway/clients/claude-code#byok-claude-subscription'),
    'https://coder.com/beta-docs/ai-coder/ai-gateway/clients/claude-code#byok-claude-subscription');
  for (const path of ['javascript:alert(1)', '//evil.test', '/../../escape', '/\\evil.test']) assert.throws(() => resultUrl(path));
});
