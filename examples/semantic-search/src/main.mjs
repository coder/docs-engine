import './style.css';
import { resultUrl } from './search.mjs';

const $ = id => document.getElementById(id);
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
let id = 0;
let ready = false;
let semanticReady = false;
let debounce;
function status(text) { $('status').textContent = text; }
function render(name, results) {
  const list = $(`${name}-results`);
  list.replaceChildren();
  if (!results.length) {
    const empty = document.createElement('li'); empty.className = 'empty';
    empty.textContent = 'No matching pages.'; list.append(empty); return;
  }
  for (const [rank, result] of results.slice(0, 5).entries()) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = resultUrl(result.url); link.target = '_blank'; link.rel = 'noopener noreferrer';
    const number = document.createElement('span'); number.className = 'rank'; number.textContent = String(rank + 1).padStart(2, '0');
    const title = document.createElement('strong'); title.textContent = result.title;
    link.append(number, title);
    const path = document.createElement('div'); path.className = 'path'; path.textContent = result.url;
    const excerpt = document.createElement('p'); excerpt.textContent = result.content.slice(0, 260) + (result.content.length > 260 ? '…' : '');
    item.append(link, path, excerpt);
    if (name === 'hybrid') {
      const signals = document.createElement('div'); signals.className = 'signals';
      signals.textContent = [result.keywordRank && `Keyword #${result.keywordRank}`, result.semanticRank && `Semantic #${result.semanticRank}`].filter(Boolean).join(' · ');
      item.append(signals);
    }
    list.append(item);
  }
}
function search() {
  clearTimeout(debounce);
  if (!ready) return;
  id++;
  const query = $('query').value.trim();
  if (!query) {
    for (const name of ['keyword', 'semantic', 'hybrid']) render(name, []);
    status('Enter a documentation question.'); return;
  }
  status(semanticReady ? 'Searching keywords and meaning…' : 'Searching the current keyword index…');
  worker.postMessage({ type: 'search', query, id });
}
$('search-form').addEventListener('submit', event => { event.preventDefault(); search(); });
$('query').addEventListener('input', () => { id++; clearTimeout(debounce); debounce = setTimeout(search, 300); });
document.querySelectorAll('[data-query]').forEach(button => button.addEventListener('click', () => { $('query').value = button.dataset.query; search(); }));
$('enable').addEventListener('click', () => { $('enable').disabled = true; $('enable').textContent = 'Loading model…'; worker.postMessage({ type: 'enable' }); });
worker.onmessage = ({ data }) => {
  if (data.type === 'ready') {
    ready = true;
    $('search-button').disabled = false; $('enable').disabled = false;
    $('corpus').textContent = `${data.manifest.pages} pages · ${data.manifest.chunks.toLocaleString()} section chunks · 384 dimensions`;
    search();
  } else if (data.type === 'status') status(data.message);
  else if (data.type === 'semantic-ready') {
    semanticReady = true;
    $('enable').textContent = 'Semantic search ready';
    $('cold').textContent = `Model + vector initialization: ${(data.modelLoadMs / 1000).toFixed(2)} s`;
    search();
  } else if (data.type === 'keyword' && data.id === id) {
    render('keyword', data.results);
    if (!semanticReady) status('Keyword results ready. Enable semantic search to compare.');
  } else if (data.type === 'results' && data.id === id) {
    render('semantic', data.semantic); render('hybrid', data.hybrid);
    $('timing').textContent = `Query embedding ${data.embeddingMs.toFixed(0)} ms · Vector + fusion ${data.retrievalMs.toFixed(0)} ms · Keyword ${data.keywordMs.toFixed(0)} ms`;
    status('Search complete. Compare the top five pages below.');
  } else if (data.type === 'error' || data.type === 'semantic-error') {
    status(`${data.message}${ready ? ' Keyword search remains available.' : ''}`);
    if (data.type === 'semantic-error') { $('enable').disabled = false; $('enable').textContent = 'Retry semantic search'; }
  }
};
worker.onerror = event => status(`Search worker failed: ${event.message}. Reload after checking setup.`);
worker.postMessage({ type: 'init' });
