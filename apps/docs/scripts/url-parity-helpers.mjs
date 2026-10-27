import { USER_CONTENT_PREFIX } from "@coder/docs-config";
import { VERSION_SIGIL, versionSegment } from "@coder/docs-manifest/version-segment";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { documentOf } from "./html-dom.mjs";

/**
 * The classic site's route for a manifest path (coder.com's
 * `convertPathToRoute`): `./admin/users.md` is `admin/users`, and an index or
 * README names its directory.
 *
 * @param {string} manifestPath
 * @returns {string}
 */
export function classicRoute(manifestPath) {
  let route = manifestPath.startsWith("./") ? manifestPath.slice(2) : manifestPath;
  for (const suffix of ["README.md", "index.md", ".md"]) {
    if (route.endsWith(suffix)) route = route.slice(0, -suffix.length);
  }
  return route.replace(/^\/+|\/+$/g, "");
}

/**
 * Every page the classic site serves for one manifest: each node with a path,
 * once, in manifest order, plus the `/about` alias the classic site gives a
 * first entry titled About. `file` is relative to the docs/ directory.
 *
 * @param {{ routes?: Array<{ path?: string; children?: unknown[] }> }} manifest
 * @returns {Array<{ route: string; file: string }>}
 */
export function manifestPages(manifest) {
  const pages = [];
  const seen = new Set();
  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      if (node.path) {
        const route = classicRoute(node.path);
        if (!seen.has(route)) {
          seen.add(route);
          pages.push({ route, file: node.path.replace(/^\.\//, "") });
        }
      }
      walk(node.children);
    }
  };
  walk(manifest.routes);
  const first = manifest.routes?.[0];
  if (first?.title === "About" && first.path && !seen.has("about")) {
    pages.splice(1, 0, { route: "about", file: first.path.replace(/^\.\//, "") });
  }
  return pages;
}

const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

const classicProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSlug);

/**
 * The anchors a classic page offers: every element id its renderer emits, in
 * document order, through the same remark/rehype stack (rehype-slug over the
 * rendered headings). The h1 is left out: it is the top of the page, where a
 * fragment the new site lacks lands anyway.
 *
 * @param {string} markdown
 * @returns {Promise<string[]>}
 */
export async function classicAnchorIds(markdown) {
  const tree = await classicProcessor.run(
    classicProcessor.parse(markdown.replace(FRONT_MATTER, "")),
  );
  const ids = [];
  const walk = (node) => {
    if (
      node.type === "element" &&
      node.tagName !== "h1" &&
      typeof node.properties?.id === "string"
    ) {
      ids.push(node.properties.id);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return ids;
}

/**
 * Every element id in a rendered page: a fragment resolves to any of them.
 *
 * @param {string} html
 * @returns {Set<string>}
 */
export function pageIds(html) {
  return new Set([...documentOf(html).querySelectorAll("[id]")].map((el) => el.id));
}

const looseId = (id) => id.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Whether a fragment reaches an element on the page: its own id, or the
 * sanitizer-prefixed id of a raw-HTML anchor, which the engine's client maps
 * `#x` to.
 *
 * @param {string} anchor
 * @param {Set<string>} siteIds
 */
export function anchorResolves(anchor, siteIds) {
  return siteIds.has(anchor) || siteIds.has(`${USER_CONTENT_PREFIX}${anchor}`);
}

/**
 * Classic anchors the new page lacks, each with its mismatch kind and the
 * likeliest cause: a site id that differs only in punctuation or drops a
 * "Step N" or "N." prefix (`anchor-changed`), or a heading turned into a tab
 * label (`anchor-missing`, `reason=tab-label`). A raw-HTML anchor the
 * sanitizer prefixed resolves (see `anchorResolves`).
 *
 * @param {readonly string[]} classicIds
 * @param {Set<string>} siteIds
 * @returns {Array<{ anchor: string; kind: string; renamedTo?: string; reason?: string }>}
 */
export function compareAnchors(classicIds, siteIds) {
  const byLoose = new Map();
  for (const id of siteIds) if (!byLoose.has(looseId(id))) byLoose.set(looseId(id), id);
  const tabValues = new Set(
    [...siteIds].flatMap((id) => {
      const match = id.startsWith(USER_CONTENT_PREFIX) ? null : /-content-(.+)$/.exec(id);
      return match ? [match[1]] : [];
    }),
  );
  return classicIds
    .filter((id) => !anchorResolves(id, siteIds))
    .map((anchor) => {
      const unnumbered = anchor.replace(/^(?:step-)?\d+-/, "");
      if (unnumbered !== anchor && siteIds.has(unnumbered)) {
        return { anchor, kind: "anchor-changed", renamedTo: unnumbered, reason: "step-prefix" };
      }
      const renamedTo = byLoose.get(looseId(anchor));
      if (renamedTo) return { anchor, kind: "anchor-changed", renamedTo, reason: "punctuation" };
      if (tabValues.has(anchor) || tabValues.has(anchor.replace(/-\d+$/, ""))) {
        return { anchor, kind: "anchor-missing", reason: "tab-label" };
      }
      return { anchor, kind: "anchor-missing" };
    });
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function tokenize(source) {
  const tokens = [];
  let literal = "";
  let i = 0;
  while (i < source.length) {
    const name = /^:([A-Za-z_]\w*)/.exec(source.slice(i));
    if (!name) {
      literal += source[i++];
      continue;
    }
    if (literal) tokens.push({ type: "literal", value: literal });
    literal = "";
    i += name[0].length;
    let pattern;
    if (source[i] === "(") {
      let depth = 0;
      const start = i;
      do {
        if (source[i] === "\\") i++;
        else if (source[i] === "(") depth++;
        else if (source[i] === ")") depth--;
        i++;
      } while (depth > 0 && i < source.length);
      pattern = source.slice(start + 1, i - 1);
    }
    const modifier = /[*+?]/.test(source[i] ?? "") ? source[i++] : "";
    tokens.push({ type: "param", name: name[1], pattern, modifier });
  }
  if (literal) tokens.push({ type: "literal", value: literal });
  return tokens;
}

const segmentPattern = (param) => param.pattern ?? "[^/]+";

function tokensToRegex(tokens) {
  let out = "";
  tokens.forEach((token, index) => {
    if (token.type === "literal") {
      const next = tokens[index + 1];
      const optionalSlash =
        next?.type === "param" &&
        (next.modifier === "*" || next.modifier === "?") &&
        token.value.endsWith("/");
      out += escapeRegex(optionalSlash ? token.value.slice(0, -1) : token.value);
      return;
    }
    const previous = tokens[index - 1];
    const slash = previous?.type === "literal" && previous.value.endsWith("/") ? "/" : "";
    const segment = segmentPattern(token);
    const repeated =
      token.modifier === "*" || token.modifier === "+" ? `${segment}(?:/${segment})*` : segment;
    const group = `(?<${token.name}>${repeated})`;
    out += token.modifier === "*" || token.modifier === "?" ? `(?:${slash}${group})?` : group;
  });
  return new RegExp(`^${out}$`, "i");
}

const tidyPath = (path) =>
  /^https?:\/\//.test(path) ? path : path.replace(/\/{2,}/g, "/").replace(/(.)\/+(?=$|#)/, "$1");

function fill(template, values) {
  return tidyPath(
    template.replace(/:([A-Za-z_]\w*)(\([^)]*\))?[*+?]?/g, (_, name) => values[name] ?? ""),
  );
}

/**
 * A Next.js redirect rule (the `redirects.json` shape) compiled to a matcher.
 * `apply` returns the destination for a matching path, or null.
 *
 * @param {{ source: string; destination: string }} rule
 */
export function compileRule(rule) {
  const tokens = tokenize(rule.source);
  const regex = tokensToRegex(tokens);
  const params = tokens.filter((token) => token.type === "param");
  return {
    rule,
    tokens,
    params,
    pattern: params.length > 0,
    apply(path) {
      const match = regex.exec(path.length > 1 ? path.replace(/\/+$/, "") : path);
      return match ? fill(rule.destination, match.groups ?? {}) : null;
    },
  };
}

function pageUnder(destination, name, pages) {
  const at = destination.search(new RegExp(`:${name}(?![\\w])`));
  const prefix =
    at === -1
      ? ""
      : destination
          .slice(0, at)
          .replace(/^\/docs\/?/, "")
          .replace(/^@:\w+(?:\([^)]*\))?\/?/, "");
  const rests = pages
    .filter((route) => route.startsWith(prefix) && route.length > prefix.length)
    .map((route) => route.slice(prefix.length));
  return rests.find((rest) => rest.includes("/")) ?? rests[0];
}

/**
 * The paths a rule turns into, one per version tag it accepts. Each other
 * parameter is sampled empty (the destination's root), with the rest of a
 * real page under the destination's prefix, or with the first of its literal
 * alternatives, whichever the rule accepts first. A rule none of these fit has
 * no samples and is left for a reviewer.
 *
 * @param {ReturnType<typeof compileRule>} compiled
 * @param {{ tags: readonly string[]; pages: readonly string[] }} sample  `vX.Y.Z` tags and classic page slugs
 * @returns {Array<{ from: string; to: string }>}
 */
export function destinationSamples(compiled, { tags, pages }) {
  let combos = [{ values: {}, key: "" }];
  for (const param of compiled.params) {
    const accepts = new RegExp(`^(?:${segmentPattern(param)})$`);
    const optional = param.modifier === "*" || param.modifier === "?";
    const tagValues =
      param.pattern && !accepts.test("") ? tags.filter((tag) => accepts.test(tag)) : [];
    const alternative = /^[\w.-]+(?:\|[\w.-]+)*$/.exec(param.pattern ?? "")?.[0].split("|")[0];
    const values =
      tagValues.length > 0
        ? tagValues
        : ["", pageUnder(compiled.rule.destination, param.name, pages), alternative].filter(
            (value) => value !== undefined && ((value === "" && optional) || accepts.test(value)),
          );
    if (values.length === 0) return [];
    const isTag = tagValues.length > 0;
    combos = combos.flatMap((combo) =>
      values.map((value) => ({
        values: { ...combo.values, [param.name]: value },
        key: isTag ? `${combo.key}|${value}` : combo.key,
      })),
    );
  }
  const samples = new Map();
  for (const { values, key } of combos) {
    if (samples.has(key)) continue;
    const from = tidyPath(
      compiled.tokens
        .map((token) => (token.type === "literal" ? token.value : values[token.name]))
        .join(""),
    );
    const to = compiled.apply(from);
    if (to !== null) samples.set(key, { from, to });
  }
  return [...samples.values()];
}

/**
 * Follow a path through the rules the way a browser follows a redirect chain:
 * the first matching rule wins each hop.
 *
 * @param {string} start
 * @param {ReadonlyArray<ReturnType<typeof compileRule>>} rules
 * @returns {{ target: string; hops: number } | { loop: true; target: string; hops: number }}
 */
export function followRedirects(start, rules, maxHops = 10) {
  let current = start;
  const seen = new Set([current]);
  for (let hops = 0; hops < maxHops; hops++) {
    if (/^https?:\/\//.test(current)) return { target: current, hops };
    const [path, hash] = current.split("#");
    let next = null;
    for (const rule of rules) {
      next = rule.apply(path);
      if (next !== null) break;
    }
    if (next === null) return { target: current, hops };
    if (hash !== undefined && !next.includes("#")) next = `${next}#${hash}`;
    if (seen.has(next)) return { loop: true, target: next, hops: hops + 1 };
    seen.add(next);
    current = next;
  }
  return { loop: true, target: current, hops: maxHops };
}

/**
 * The release line and page slug a classic `/docs` URL addresses. `line` is
 * null for the unversioned URL (the mainline). URLs for docs the new site does
 * not serve (code-server, the v1 docs, a branch preview) come back as
 * `outside`; a path that is not under /docs is null.
 *
 * @param {string} url
 */
export function parseClassicDocsPath(url) {
  const [beforeHash, anchor] = url.split("#");
  const pathOnly = beforeHash.split("?")[0];
  if (pathOnly !== "/docs" && !pathOnly.startsWith("/docs/")) return null;
  const segments = pathOnly.slice("/docs".length).split("/").filter(Boolean);
  const withAnchor = (result) => (anchor ? { ...result, anchor } : result);
  const first = segments[0];
  if (first === "code-server" || first === "v1") return { outside: first };
  let line = null;
  if (first?.startsWith(VERSION_SIGIL)) {
    let ref;
    try {
      ref = decodeURIComponent(first.slice(1));
    } catch {
      ref = first.slice(1);
    }
    const version = /^v(\d+)\.(\d+)(?:\.\d+.*)?$/.exec(ref) ?? /^release\/(\d+)\.(\d+)$/.exec(ref);
    if (version) line = `${version[1]}.${version[2]}`;
    else if (ref === "main") line = "main";
    else return { outside: `ref ${ref}` };
    segments.shift();
  } else if (first && /^v\d+\.\d+$/.test(first)) {
    line = first.slice(1);
    segments.shift();
  }
  return withAnchor({ line, slug: segments.join("/") });
}

/**
 * Where the new site serves a line's page: the mainline at the root, every
 * other version under its `versionSegment`. No base path, no trailing slash.
 *
 * @param {string} line
 * @param {string} mainline
 * @param {string} slug
 */
export function sitePagePath(line, mainline, slug) {
  const prefix = line === mainline ? "" : `/${versionSegment(line)}`;
  return `${prefix}/${slug}`.replace(/(.)\/$/, "$1") || "/";
}

/**
 * The version prefixes the classic site accepts for one line, applied to a
 * slug: the pretty `vX.Y` alias its sidebar links use, `@vX.Y`, the `@vX.Y.Z`
 * tag its version switcher links use, and the release branch, encoded or not.
 * The `vX.Y` and `@vX.Y.Z` forms are this site's own (`version-url-form`); the
 * router redirects `@vX.Y` and the release branch to `vX.Y`
 * (`version-url-form-classic`). Both must resolve.
 *
 * @param {{ id: string; tag?: string }} line
 * @param {string} slug
 * @returns {Array<{ path: string; kind: "version-url-form" | "version-url-form-classic" }>}
 */
export function versionFormPaths(line, slug) {
  const forms = [
    { prefix: versionSegment(line.id), kind: "version-url-form" },
    { prefix: `@v${line.id}`, kind: "version-url-form-classic" },
  ];
  if (line.tag) forms.push({ prefix: versionSegment(line.tag), kind: "version-url-form" });
  forms.push({ prefix: `@release%2F${line.id}`, kind: "version-url-form-classic" });
  forms.push({ prefix: `@release/${line.id}`, kind: "version-url-form-classic" });
  return forms.map(({ prefix, kind }) => ({ path: `/${prefix}${slug ? `/${slug}` : ""}`, kind }));
}

/** Mismatch kinds reported without failing the run. */
export const INFO_KINDS = new Set(["redirect-unchecked"]);

const approvalKey = (entry) => `${entry.kind}|${entry.url}|${entry.anchor ?? ""}`;

/**
 * Split mismatches into the ones an approvals file accepts and the ones that
 * fail, and name the approvals that no longer match anything.
 *
 * @template {{ kind: string; url: string; anchor?: string }} M
 * @param {M[]} mismatches
 * @param {Array<{ kind: string; url: string; anchor?: string; reason?: string }>} approvals
 */
export function applyApprovals(mismatches, approvals) {
  const keys = new Set(approvals.map(approvalKey));
  const hit = new Set();
  const failing = [];
  const approved = [];
  for (const mismatch of mismatches) {
    const key = approvalKey(mismatch);
    if (keys.has(key)) {
      approved.push(mismatch);
      hit.add(key);
    } else failing.push(mismatch);
  }
  return { failing, approved, stale: approvals.filter((entry) => !hit.has(approvalKey(entry))) };
}

/**
 * @template {{ kind: string }} M
 * @param {M[]} mismatches
 * @returns {Array<[string, M[]]>}
 */
export function groupByKind(mismatches) {
  const groups = new Map();
  for (const mismatch of mismatches) {
    const list = groups.get(mismatch.kind) ?? [];
    list.push(mismatch);
    groups.set(mismatch.kind, list);
  }
  return [...groups].toSorted((a, b) => b[1].length - a[1].length);
}
