import { createContentHighlighter } from "fumadocs-core/search";
import { toSearchText } from "../src/search.js";

// Element names the finding showed surviving as live elements in a result.
export const FORBIDDEN_ELEMENTS = "iframe, meta, style, object, form, script";

// Corpus-shaped paragraphs: prose with an earlier `<` that makes the strip pass classify the rest as text.
export const CORPUS_PARAGRAPHS = [
  'Needs CPU < 2 cores for a workspace <iframe srcdoc="<svg onload=alert(document.domain)>"></iframe> now.',
  'Create a workspace template <<iframe srcdoc="<script>parent.document.title=1&amp;lt;/script&amp;gt;"> and start coding.',
  'Use a < b for a workspace <meta http-equiv="refresh" content="0;url=https://example.invalid/"> here.',
  "Check a < b on every workspace <style>body{background:red}</style> before you start.",
  'A workspace <object data="https://example.invalid/x"> note with a < b.',
  'Pick a workspace <form action="https://example.invalid/"> with a < b.',
];

// What an index published before `toSearchText` stopped emitting entities holds: closing tags stripped, brackets entity-escaped.
export function legacyIndexText(paragraph: string): string {
  return paragraph
    .replace(/<\/[a-z]+>/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function highlightedIndexTexts(query: string): string[] {
  const highlighter = createContentHighlighter(query);
  return CORPUS_PARAGRAPHS.flatMap((paragraph) => [
    highlighter.highlightMarkdown(toSearchText(paragraph)),
    highlighter.highlightMarkdown(legacyIndexText(paragraph)),
  ]);
}
