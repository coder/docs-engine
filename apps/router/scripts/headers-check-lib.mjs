// Pure helpers for headers-check.mjs; nothing here touches the network.

/**
 * The router's `SECURITY` map and `SVG_CSP`, read from archive.ts's source so the check needs no install.
 *
 * @param {string} source - the text of apps/router/lib/archive.ts
 * @returns {{ security: Record<string, string>, svgCsp: string }}
 */
export function expectedFromArchiveSource(source) {
  const map = source.match(/const SECURITY\b[^=]*=\s*\{([\s\S]*?)\};/);
  if (!map) throw new Error("archive.ts: no `const SECURITY = { ... };` map found");
  /** @type {Record<string, string>} */
  const security = {};
  // A value may be several string literals joined with `+`.
  const entry = /"([a-z-]+)"\s*:\s*((?:"[^"]*"\s*\+?\s*)+),?/g;
  for (const [, name, literals] of map[1].matchAll(entry)) {
    security[name] = [...literals.matchAll(/"([^"]*)"/g)].map(([, part]) => part).join("");
  }
  const svg = source.match(/const SVG_CSP\s*=\s*"([^"]*)"/);
  if (!svg) throw new Error('archive.ts: no `const SVG_CSP = "..."` literal found');
  for (const name of ["content-security-policy", "x-content-type-options"]) {
    if (!security[name]) throw new Error(`archive.ts: the SECURITY map has no ${name}`);
  }
  return { security, svgCsp: svg[1] };
}

/**
 * A CSP header as directive name (lowercased) → set of source expressions.
 *
 * @param {string} value
 * @returns {Map<string, Set<string>>}
 */
export function parseCsp(value) {
  const directives = new Map();
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    const key = name.toLowerCase();
    // Browsers ignore a repeated directive.
    if (!directives.has(key)) directives.set(key, new Set(sources));
  }
  return directives;
}

/** Directives coder.com may add sources to (its own frame-ancestors origins) but not remove any from. */
export const WIDENABLE = new Set(["frame-ancestors"]);

/**
 * One line per difference between two policies' directive sets; empty when they match.
 *
 * @param {string} expected
 * @param {string | null} actual
 * @param {{ widenable?: Set<string> }} [options]
 * @returns {string[]}
 */
export function diffCsp(expected, actual, { widenable = new Set() } = {}) {
  if (actual == null) return ["Content-Security-Policy header is missing"];
  const want = parseCsp(expected);
  const got = parseCsp(actual);
  const problems = [];
  for (const [name, sources] of want) {
    const served = got.get(name);
    if (!served) {
      problems.push(`- ${[name, ...sources].join(" ")}   (directive missing)`);
      continue;
    }
    const missing = [...sources].filter((source) => !served.has(source));
    const extra = [...served].filter((source) => !sources.has(source));
    if (missing.length) problems.push(`- ${name}: missing ${missing.join(" ")}`);
    if (extra.length && !widenable.has(name)) problems.push(`+ ${name}: extra ${extra.join(" ")}`);
  }
  for (const [name, sources] of got) {
    if (!want.has(name))
      problems.push(`+ ${[name, ...sources].join(" ")}   (directive not expected)`);
  }
  return problems;
}

/**
 * @param {string | null} value
 */
function normalizeContentType(value) {
  return (value ?? "")
    .split(";")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .join("; ");
}

/**
 * @typedef {{ label: string, path: string, kind: "page" | "svg" | "text", contentType?: string }} Target
 * @typedef {{ status: number, headers: { get(name: string): string | null } }} Observed
 */

/**
 * The URLs the check fetches, relative to the docs base.
 *
 * @param {(path: string) => string} contentTypeFor - the publish step's type map
 * @returns {Target[]}
 */
export function headerTargets(contentTypeFor) {
  return [
    { label: "home page", path: "/", kind: "page" },
    { label: "deeper page", path: "/install", kind: "page" },
    // A corpus image from coder/coder's docs/images/, not an engine asset.
    { label: "corpus SVG", path: "/images/ide-icons.svg", kind: "svg" },
    {
      label: "Markdown twin",
      path: "/install.md",
      kind: "text",
      contentType: contentTypeFor("install.md"),
    },
    { label: "llms.txt", path: "/llms.txt", kind: "text", contentType: contentTypeFor("llms.txt") },
  ];
}

/**
 * Every way one response differs from what the router sends.
 *
 * @param {Target} target
 * @param {Observed} response
 * @param {{ security: Record<string, string>, svgCsp: string }} expected
 * @returns {string[]}
 */
export function checkResponse(target, response, expected) {
  const problems = [];
  if (response.status !== 200) problems.push(`status ${response.status}, expected 200`);

  const csp =
    target.kind === "svg" ? expected.svgCsp : expected.security["content-security-policy"];
  const cspDiff = diffCsp(csp, response.headers.get("content-security-policy"), {
    widenable: target.kind === "svg" ? new Set() : WIDENABLE,
  });
  if (cspDiff.length) {
    problems.push(
      "Content-Security-Policy differs from the router's",
      `  expected: ${csp}`,
      `  served:   ${response.headers.get("content-security-policy") ?? "(none)"}`,
      ...cspDiff.map((line) => `  ${line}`),
    );
  }
  if (
    target.kind === "svg" &&
    !parseCsp(response.headers.get("content-security-policy") ?? "").has("sandbox")
  ) {
    problems.push("SVG is served without the CSP `sandbox` directive");
  }

  for (const [name, value] of Object.entries(expected.security)) {
    if (name === "content-security-policy") continue;
    const served = response.headers.get(name);
    if ((served ?? "").trim().toLowerCase() !== value.toLowerCase()) {
      problems.push(`${name}: expected "${value}", served "${served ?? "(none)"}"`);
    }
  }

  if (target.contentType) {
    const served = response.headers.get("content-type");
    if (normalizeContentType(served) !== normalizeContentType(target.contentType)) {
      problems.push(
        `content-type: expected "${target.contentType}", served "${served ?? "(none)"}"`,
      );
    }
  }
  return problems;
}

/**
 * One `ok`/`FAIL` line per URL with its diff beneath, then a verdict.
 *
 * @param {{ url: string, target: Target, problems: string[] }[]} results
 */
export function formatReport(results) {
  const lines = [];
  for (const { url, target, problems } of results) {
    lines.push(`${problems.length ? "FAIL" : "ok  "} ${target.label} ${url}`);
    for (const problem of problems) lines.push(`       ${problem}`);
  }
  const failed = results.filter((result) => result.problems.length).length;
  lines.push(
    failed
      ? `${failed} of ${results.length} URLs drifted from the router's headers.`
      : `All ${results.length} URLs carry the router's headers.`,
  );
  return lines.join("\n");
}
