// Pure helpers for scripts/csp-check.mjs, split out so the parsing and
// per-script policy checks can be unit tested without a built export.
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";

/**
 * Parse a `Content-Security-Policy` header value into a directive -> token
 * list map, e.g. `"script-src 'self'; object-src 'none'"` ->
 * `{ "script-src": ["'self'"], "object-src": ["'none'"] }`.
 *
 * @param {string} csp
 * @returns {Record<string, string[]>}
 */
export function parseCsp(csp) {
  const directives = {};
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...tokens] = trimmed.split(/\s+/);
    directives[name] = tokens;
  }
  return directives;
}

// The HTML spec's "JavaScript MIME type essence match" set (plus `module`
// and the no-`type`/empty-`type` cases handled below): a `<script>` whose
// `type` is anything else — `application/json`, `application/ld+json`,
// `importmap`, `speculationrules`, etc. — is a data block browsers never
// hand to script-src, so it needs no policy coverage.
const JAVASCRIPT_MIME_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/**
 * Is a `<script>`'s `type` attribute value one that makes it executable
 * script, per the HTML spec (case-insensitive, surrounding whitespace
 * trimmed)? No `type` attribute, an empty `type`, `module`, and the
 * JavaScript MIME types all count; anything else (`application/json`,
 * `importmap`, `speculationrules`, ...) is a data block.
 *
 * @param {string | undefined} type
 * @returns {boolean}
 */
export function isJavaScriptScriptType(type) {
  if (type === undefined) return true;
  const normalized = type.trim().toLowerCase();
  if (normalized === "" || normalized === "module") return true;
  return JAVASCRIPT_MIME_TYPES.has(normalized);
}

/**
 * Extract every executable `<script>` tag from one HTML document: the
 * same-origin chunk tags and inline bootstrap/flight scripts a Next.js
 * static export emits. A `<script type="...">` whose type is not a
 * JavaScript MIME type (`application/json`, `importmap`,
 * `speculationrules`, ...) is a data block, not code — browsers never apply
 * script-src to it, so it is skipped.
 * Parsed by jsdom, including `<template>` content and SVG `<script href>`.
 *
 * @param {string} html
 * @returns {Array<{ type: "inline", body: string } | { type: "src", src: string }>}
 */
export function extractScripts(html) {
  const scripts = [];
  for (const el of scriptElements(new JSDOM(html).window.document)) {
    if (!isJavaScriptScriptType(el.getAttribute("type") ?? undefined)) continue;
    const src =
      el.namespaceURI === SVG_NS
        ? (el.getAttribute("href") ?? el.getAttributeNS(XLINK_NS, "href"))
        : el.getAttribute("src");
    scripts.push(
      src === null ? { type: "inline", body: el.textContent ?? "" } : { type: "src", src },
    );
  }
  return scripts;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

// Template content is a separate fragment that querySelectorAll does not enter.
function* scriptElements(root) {
  for (const el of root.querySelectorAll("script, template")) {
    if (el.localName === "script") yield el;
    else if (el.content) yield* scriptElements(el.content);
  }
}

/**
 * The `'sha256-...'` CSP source expression for a script body: base64 of the
 * SHA-256 digest of the exact text between the script tags, no trimming or
 * other normalization, per the CSP spec's hash-source algorithm.
 *
 * @param {string} body
 * @returns {string} e.g. `"'sha256-abc123...='"` (already single-quoted)
 */
export function scriptHash(body) {
  const digest = createHash("sha256").update(body, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

/**
 * Is a `<script src="...">` value same-origin, i.e. does it carry no scheme
 * or host of its own? A scheme-relative (`//host/...`) or absolute
 * (`https://host/...`) URL is cross-origin regardless of host; anything
 * else (a root-relative or relative path) resolves against the document's
 * own origin.
 *
 * @param {string} src
 * @returns {boolean}
 */
export function isSameOriginSrc(src) {
  return !/^([a-z][a-z0-9+.-]*:)?\/\//i.test(src);
}

/**
 * Check one extracted script against a policy's `script-src` token list.
 *
 * @param {{ type: "inline", body: string } | { type: "src", src: string }} script
 * @param {string[]} scriptSrcTokens
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkScript(script, scriptSrcTokens) {
  const tokens = new Set(scriptSrcTokens);
  if (script.type === "src") {
    if (tokens.has("'self'") && isSameOriginSrc(script.src)) return { ok: true };
    if (tokens.has(script.src)) return { ok: true };
    return {
      ok: false,
      reason: `script src "${script.src}" is not covered by 'self' or an explicit source in script-src`,
    };
  }
  if (tokens.has("'unsafe-inline'")) return { ok: true };
  const hash = scriptHash(script.body);
  if (tokens.has(hash)) return { ok: true };
  return {
    ok: false,
    reason: `inline script is not covered by 'unsafe-inline' or a hash in script-src (needs ${hash})`,
  };
}
