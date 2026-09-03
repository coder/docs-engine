// Pure helpers for scripts/csp-check.mjs, split out so the parsing and
// per-script policy checks can be unit tested without a built export.
import { createHash } from "node:crypto";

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

/**
 * Extract every `<script>` tag from one HTML document: the same-origin
 * chunk tags and inline bootstrap/flight scripts a Next.js static export
 * emits.
 * Matching is a plain regex over the serialized HTML, not a full parse: it
 * is only asked to find `<script ...>...</script>` tags, which Next always
 * emits well-formed and un-nested.
 *
 * @param {string} html
 * @returns {Array<{ type: "inline", body: string } | { type: "src", src: string }>}
 */
export function extractScripts(html) {
  const scripts = [];
  const scriptTag = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match = scriptTag.exec(html);
  while (match !== null) {
    const [, attrs, body] = match;
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    scripts.push(
      srcMatch ? { type: "src", src: srcMatch[1] ?? srcMatch[2] } : { type: "inline", body },
    );
    match = scriptTag.exec(html);
  }
  return scripts;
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
