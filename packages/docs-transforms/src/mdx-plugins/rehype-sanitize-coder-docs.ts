// Sanitize the raw HTML that `rehype-raw` reparses out of the `.md` corpus,
// without touching the MDX nodes our own remark plugins and Fumadocs inject.
//
// The pipeline sets `allowDangerousHtml` and runs `rehype-raw`, which turns raw
// HTML strings from the corpus (`<table>`, `<img>`, and anything else an author
// wrote) into real hast element nodes. Nothing downstream sanitizes them, so a
// literal `<script>`, `<iframe>`, `<img onerror=...>`, inline `style`, or a
// `javascript:` href would survive into the prerendered static HTML and run in
// the browser. This plugin closes that hole by running `hast-util-sanitize`
// over the tree.
//
// PRECONDITION: this plugin is only safe while the corpus compiles as `.md`.
// In `.md` mode raw HTML can only ever become plain hast elements, so every
// MDX/JSX/expression node in the tree comes from our own trusted code (the
// tabs/accordion/callout remark plugins, Fumadocs' frontmatter/TOC/structured
// -data injection) and can be passed through. The moment this pipeline compiles
// author-written `.mdx`, expression nodes carry arbitrary author code straight
// through the sanitizer by design — the sync layer's .md-only emission is the
// gate that keeps this true, and it cannot be enforced from inside this plugin.
//
// Because `hast-util-sanitize` does not understand those MDX node types (it
// would silently drop them, deleting every tab, accordion, and callout), the
// walk below replaces each one with an inert placeholder element carrying an
// unguessable per-run token, sanitizes the whole tree in a single pass (so the
// schema's ancestor constraints — td needs its table, li its list — see the
// real tree shape), and then restores the originals. An MDX node's own hast
// children ride along inside its placeholder rather than being detached into
// a separate fragment, so they keep their real ancestors during that single
// pass: a tr inside a Gate inside a table still sees the table and survives
// (`hast-util-sanitize` walks the full ancestor stack, and the placeholder in
// between does not break it). Attacker HTML cannot forge a placeholder: it
// cannot know the token, and every placeholder left over after restoration is
// deleted.

import { randomUUID } from "node:crypto";
import { USER_CONTENT_PREFIX } from "@coder/docs-config";
import { type Schema, defaultSchema, sanitize } from "hast-util-sanitize";

/** The slice of a hast node the plugins in this module read and rewrite. */
export type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  [key: string]: unknown;
};

// Node types that `rehype-raw` must pass through (see `mdx-config.ts`, which
// feeds this same list to rehype-raw's `passThrough`) and that
// `hast-util-sanitize` cannot handle.
export const MDX_PASSTHROUGH_TYPES = [
  "mdxjsEsm",
  "mdxFlowExpression",
  "mdxTextExpression",
  "mdxJsxFlowElement",
  "mdxJsxTextElement",
] as const;

const MDX_PASSTHROUGH = new Set<string>(MDX_PASSTHROUGH_TYPES);

const MARKER_TAG = "mdx-passthrough-marker";

// GitHub's schema is the baseline (the corpus is meant to render "like GitHub
// shows it"), adjusted for this codebase:
//
//   - `video` (plus child `track` for captions) is added: the docs embed
//     screencasts. `src`/`poster` stay protocol-checked, so a `javascript:`
//     source is still rejected.
//   - `caption` is added, kept only inside a `table`: raw HTML tables label
//     themselves with it, and unwrapping it leaves its text as a stray row.
//   - `class` keeps GitHub's restrictive default: dropped on everything except
//     code (syntax highlighting).
//   - `clobber` is enabled for `id`/`name` only (not GitHub's full
//     `ariaDescribedBy`/`ariaLabelledBy`/`id`/`name` list): a raw-HTML author
//     can set `id="location"`, `id="getElementById"`, or `name="cookie"` and
//     shadow a `window`/`document` global that a page script reads (DOM
//     clobbering) — the corpus is untrusted public-contributor Markdown, not
//     first-party content. `hast-util-sanitize` has no way to clobber-prefix
//     only *raw-HTML* ids: by the time this plugin runs, `rehype-raw` has
//     already reparsed the whole tree through `parse5`, so a heading's
//     `id` (set by fumadocs' `remarkHeading` at the remark stage, before
//     `rehype-raw` ever runs) and a GFM footnote's `id` (already namespaced
//     `user-content-fn-*` by `remark-rehype`, same stage) look identical to an
//     attacker's raw `<div id="…">` — plain `element` nodes with an `id`
//     property. `rehypeProtectTrustedIds` (registered in `mdx-config.ts`
//     *before* `rehype-raw`) closes that gap: at that earlier point raw HTML
//     is still an unparsed `raw` string, so any `element` already carrying an
//     `id`/`name` is provably trusted, and the plugin stashes it under a
//     per-run-token-guarded property name so `rehype-raw`'s reparse carries it
//     through untouched by this schema's `clobber`. `rehypeRestoreTrustedIds`
//     (registered right after this plugin) restores the stashed ids/names and
//     rewrites in-page `#fragment` links that targeted a raw id to its new
//     `user-content-` form, so those anchors keep working; heading and
//     footnote anchors were never touched, so their links need no rewrite.
//   - Inline `style` stays stripped (not in any allowlist): the docs should not
//     rely on inline styles, and it is a common injection vector. Shiki's
//     token styles survive because the highlighter runs after this plugin.
//   - `data-fd-step` is allowed on headings only — that is the one place
//     fumadocs' remarkSteps ever sets it, and allowing it everywhere would let
//     raw HTML stamp arbitrary elements into the numbered-steps TOC.
//
// defaultSchema is treated as immutable: every field this overrides is rebuilt
// as a fresh array/object rather than mutated in place.
export const coderSanitizeSchema: Schema = {
  ...defaultSchema,
  // GitHub's own clobber list also covers `ariaDescribedBy`/`ariaLabelledBy`;
  // this schema narrows it to `id`/`name`. The load-bearing reason is
  // concrete, not general: fumadocs' GFM footnote rendering sets
  // `ariaDescribedBy: ["footnote-label"]` on every footnote-reference link,
  // pointing at the bare, trusted `<h2 id="footnote-label">` the footnotes
  // section renders. Clobbering `ariaDescribedBy` here would prefix that
  // reference (or the id it targets) without the same trusted-id protection
  // this schema builds for `id`/`name`, dangling every footnote's
  // accessible-description link. `id`/`name` get that protection
  // (`rehypeProtectTrustedIds`/`rehypeRestoreTrustedIds`, below); the aria
  // pair does not, so leaving it out of `clobber` is the safe default until
  // it does.
  clobber: ["id", "name"],
  clobberPrefix: USER_CONTENT_PREFIX,
  tagNames: [...(defaultSchema.tagNames ?? []), "video", "track", "caption"],
  ancestors: { ...defaultSchema.ancestors, caption: ["table"] },
  attributes: {
    ...defaultSchema.attributes,
    // Conditional-content markers are admitted on EVERY element, not just the
    // div/span the authoring convention uses: the theme's stale-marker rule
    // (`[data-cond],[data-feature]{display:none}`) only works on markers that
    // survive sanitize. Stripping the attribute from a `<span data-cond>` or
    // `<td data-cond>` would keep the content but lose the marker that rule
    // uses to hide it. A stray marker attribute can only ever hide content,
    // never reveal it, so admitting it globally is safe.
    //
    // `dataCoderTrustedId`/`dataCoderTrustedName` are this plugin's own
    // internal stash properties (see `rehypeProtectTrustedIds` below) — they
    // must survive this pass unmolested (not stripped as unknown, not
    // clobbered — they are not `id`/`name`) so `rehypeRestoreTrustedIds` can
    // read them back afterward.
    "*": [
      ...(defaultSchema.attributes?.["*"] ?? []),
      "dataCond",
      "dataFeature",
      "dataCoderTrustedId",
      "dataCoderTrustedName",
    ],
    h1: [...(defaultSchema.attributes?.h1 ?? []), "dataFdStep"],
    h2: [...(defaultSchema.attributes?.h2 ?? []), "dataFdStep"],
    h3: [...(defaultSchema.attributes?.h3 ?? []), "dataFdStep"],
    h4: [...(defaultSchema.attributes?.h4 ?? []), "dataFdStep"],
    h5: [...(defaultSchema.attributes?.h5 ?? []), "dataFdStep"],
    h6: [...(defaultSchema.attributes?.h6 ?? []), "dataFdStep"],
    video: [
      "src",
      "poster",
      "controls",
      "width",
      "height",
      "loop",
      "muted",
      "autoPlay",
      "playsInline",
      "preload",
    ],
    source: ["src", "srcSet", "sizes", "media", "type"],
    track: ["src", "srcLang", "kind", "label", "default"],
    // The var marker stays span-scoped: unlike the gating
    // attributes it has no fail-closed CSS backstop to feed, and Var renders
    // content rather than hiding it.
    span: [...(defaultSchema.attributes?.span ?? []), "dataVar"],
  },
  protocols: {
    ...defaultSchema.protocols,
    // `tel:` joins GitHub's href allowlist: the docs-ui link guard treats it as
    // benign, and stripping it here would ship dead-looking support links.
    href: [...(defaultSchema.protocols?.href ?? []), "tel"],
    poster: ["http", "https"],
    src: [...(defaultSchema.protocols?.src ?? [])],
  },
};

// `hast-util-sanitize` accepts a hast node; the loose `HastNode` used across
// these plugins is cast to it at the single call site below.
type SanitizeInput = Parameters<typeof sanitize>[0];

interface MaskState {
  token: string;
  stash: HastNode[];
}

// Depth-first: swap every MDX node (at any depth) for a placeholder element.
// The MDX node's own hast children are masked recursively and carried INSIDE
// the placeholder — not sanitized as a detached fragment — so the single
// `sanitize` pass sees their real ancestor stack (a tr inside a Gate inside a
// table keeps its table) while raw HTML inside a Tab/Callout is sanitized too.
// Non-renderable leftovers (`raw`, `doctype`) are dropped here; everything
// else is left for `sanitize` to judge in place.
function maskMdx(children: HastNode[], state: MaskState): HastNode[] {
  const out: HastNode[] = [];
  for (const node of children) {
    if (MDX_PASSTHROUGH.has(node.type)) {
      const slot = state.stash.length;
      state.stash.push(node);
      out.push({
        type: "element",
        tagName: MARKER_TAG,
        properties: { dataMdxSlot: `${state.token}:${slot}` },
        children: Array.isArray(node.children) ? maskMdx(node.children, state) : [],
      });
      continue;
    }
    if (node.type === "element" || node.type === "text" || node.type === "comment") {
      if (node.type === "element" && Array.isArray(node.children)) {
        node.children = maskMdx(node.children, state);
      }
      out.push(node);
    }
  }
  return out;
}

// Swap placeholders back for their stashed MDX nodes, adopting the marker's
// now-sanitized children as the MDX node's own. A marker that does not carry
// this run's token (attacker-authored raw HTML) or that reuses a slot is
// deleted rather than resolved.
function restoreMdx(children: HastNode[], state: MaskState, used: Set<number>): HastNode[] {
  const out: HastNode[] = [];
  for (const node of children) {
    if (node.type === "element" && node.tagName === MARKER_TAG) {
      const slotProp = (node.properties as Record<string, unknown> | undefined)?.dataMdxSlot;
      const [token, index] = typeof slotProp === "string" ? slotProp.split(":") : [];
      const slot = Number(index);
      if (token === state.token && Number.isInteger(slot) && !used.has(slot) && state.stash[slot]) {
        used.add(slot);
        const original = state.stash[slot] as HastNode;
        if (Array.isArray(original.children)) {
          original.children = restoreMdx(
            Array.isArray(node.children) ? node.children : [],
            state,
            used,
          );
        }
        out.push(original);
      }
      continue;
    }
    if (node.type === "element" && Array.isArray(node.children)) {
      node.children = restoreMdx(node.children, state, used);
    }
    out.push(node);
  }
  return out;
}

// The schema must admit the placeholder element or `sanitize` would delete it.
function withMarker(schema: Schema): Schema {
  return {
    ...schema,
    tagNames: [...(schema.tagNames ?? []), MARKER_TAG],
    attributes: {
      ...schema.attributes,
      [MARKER_TAG]: ["dataMdxSlot"],
    },
  };
}

// Unified attacher. Used bare (`rehypeSanitizeCoderDocs`) it applies
// `coderSanitizeSchema`; `[rehypeSanitizeCoderDocs, schema]` overrides it.
// One pass over the whole tree — mask MDX nodes, run `sanitize` once (ancestor
// constraints see the real tree shape), restore the MDX nodes.
export function rehypeSanitizeCoderDocs(schema: Schema = coderSanitizeSchema) {
  return (tree: HastNode): void => {
    if (!Array.isArray(tree.children)) {
      return;
    }
    const state: MaskState = { token: randomUUID(), stash: [] };
    const masked = maskMdx(tree.children, state);
    const clean = sanitize(
      { type: "root", children: masked } as unknown as SanitizeInput,
      withMarker(schema),
    ) as unknown as HastNode;
    const kept = Array.isArray(clean.children) ? clean.children : [];
    tree.children = restoreMdx(kept, state, new Set());
  };
}

// --- Trusted-id protection ------------------------------------------------
//
// `rehypeProtectTrustedIds` runs FIRST in `mdx-config.ts`'s `rehypePlugins`,
// before `rehype-raw`. At that point raw HTML in the corpus is still an
// unparsed `raw` string node (`remarkRehypeOptions: { allowDangerousHtml:
// true }` defers parsing it to `rehype-raw`), so every `element` node already
// in the tree came from a trusted source: fumadocs' `remarkHeading` (sets
// `id` at the remark/mdast stage) or `remark-rehype`'s GFM footnote handling
// (sets `id`/`href` already namespaced `user-content-fn(ref)-*`). This plugin
// moves each such `id`/`name` into a stash property carrying this compile's
// random token, so it cannot be reconstructed by an attacker guessing the
// property name — matching the MDX-marker forgery defense above. `rehype-raw`
// then reparses the whole tree through `parse5`; arbitrary properties survive
// that round trip like any other HTML attribute.
//
// `rehypeRestoreTrustedIds` runs immediately after `rehypeSanitizeCoderDocs`.
// It reads back only stash values carrying the SAME run's token (an attacker
// who raw-HTML-authored the stash property name directly gets no token match,
// so the attribute is dropped, never resolved to `id`/`name`), repairs any
// collision clobber-prefixing itself manufactured against a trusted id/name
// (see `dedupeRawTargets`), and then rewrites in-page `#fragment` links that
// targeted a raw id/name to its new `user-content-` form — but ONLY when the
// bare fragment no longer resolves to anything in the fully-restored
// document. A raw id/name is not the only thing that can produce a given bare
// string: a heading, a GFM footnote, or another raw element can too, and a
// `#fragment` link to one of those already works. Rewriting it anyway toward
// a same-named raw element would silently hijack a working link — an
// attacker picking `id="usage"` to collide with `## Usage` would otherwise
// redirect every `[…](#usage)` link to their own element. So the rewrite
// fires only for a fragment that would otherwise dangle: `bare` resolves to
// nothing, but `user-content-bare` does.
//
// Only `<a>`'s `name` is treated as a fragment target anywhere below (in the
// dedup pass, the live-target set, and the rewrite map): per the HTML
// standard's fragment-resolution algorithm, an id match always wins, and a
// bare-name match is checked ONLY on `<a>` elements as the fallback. A `name`
// on any other tag (`<input>`, a stray `<form>`) still gets clobber-prefixed
// by the schema like any other `name` (the library's `clobber` list is not
// tag-scoped), but is never itself a link target, so treating it as one here
// would be misleading bookkeeping — collision "repair" or a rewritten link
// aimed at an attribute nothing can navigate to.

const TRUSTED_ID_PROP = "dataCoderTrustedId";
const TRUSTED_NAME_PROP = "dataCoderTrustedName";

// See the module comment above: only `<a>`'s `name` functions as a
// fragment-navigation target.
const NAME_FRAGMENT_TAGS = new Set(["a"]);

function isNameFragmentTarget(node: HastNode): boolean {
  return (
    node.type === "element" &&
    typeof node.tagName === "string" &&
    NAME_FRAGMENT_TAGS.has(node.tagName)
  );
}

// Keyed into `file.data` so the token set by the (pre-`rehype-raw`) protect
// step reaches the (post-`sanitize`) restore step across the two separate
// unified transformer calls in between.
const TRUSTED_TOKEN_DATA_KEY = "coderSanitizeTrustedIdToken";

// The minimal shape of `VFile` this module relies on — unified's transformers
// receive the real thing, but this codebase avoids depending on `vfile`'s
// types directly (see `HastNode` above for the same approach to `hast`).
interface VFileLike {
  data: Record<string, unknown>;
}

function stashProperty(
  properties: Record<string, unknown>,
  sourceKey: string,
  stashKey: string,
  token: string,
): void {
  const value = properties[sourceKey];
  if (typeof value === "string") {
    properties[stashKey] = `${token}:${value}`;
    delete properties[sourceKey];
  }
}

function protectTrustedIds(node: HastNode, token: string): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    stashProperty(properties, "id", TRUSTED_ID_PROP, token);
    stashProperty(properties, "name", TRUSTED_NAME_PROP, token);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) protectTrustedIds(child, token);
  }
}

// Registered bare, before `rehype-raw`, in `mdx-config.ts`.
export function rehypeProtectTrustedIds() {
  return (tree: HastNode, file: VFileLike): void => {
    const token = randomUUID();
    file.data[TRUSTED_TOKEN_DATA_KEY] = token;
    protectTrustedIds(tree, token);
  };
}

// A raw element's clobber-prefixed id/name, captured live (see
// `collectRawTargets`): `node`/`key` let `dedupeRawTargets` reassign the
// property in place if it collides; `bare` is the pre-clobber form the
// fragment-rewrite map is keyed on.
interface RawTarget {
  node: HastNode;
  key: "id" | "name";
  bare: string;
}

// Pass 1, BEFORE trusted ids are restored: every `id`/`name` still sitting in
// `properties` at this point is a raw-HTML one (trusted ones are still
// hidden under `TRUSTED_ID_PROP`/`TRUSTED_NAME_PROP`) and already carries the
// clobber prefix unconditionally (`clobber` prefixes every `id`/`name` it
// sees, with no exceptions), so every match here IS one `clobber` just
// rewrote. Collects a live reference to each one rather than just its value,
// since `dedupeRawTargets` may need to reassign it.
function collectRawTargets(node: HastNode, prefix: string, out: RawTarget[]): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    const id = properties.id;
    // `id.length >= prefix.length` (not `>`): an empty raw `id=""` clobbers to
    // exactly the bare prefix (bare = ""), which must still be collected and
    // deduped — it can collide with, e.g., an explicit heading id syntax
    // landing on the same string (round 3 review, D4).
    if (typeof id === "string" && id.startsWith(prefix) && id.length >= prefix.length) {
      out.push({ node, key: "id", bare: id.slice(prefix.length) });
    }
    if (isNameFragmentTarget(node)) {
      const name = properties.name;
      if (typeof name === "string" && name.startsWith(prefix) && name.length >= prefix.length) {
        out.push({ node, key: "name", bare: name.slice(prefix.length) });
      }
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectRawTargets(child, prefix, out);
  }
}

// Restores one stashed property. A value carrying this run's token is
// trusted and restored (and recorded into `restoredValues`, so
// `dedupeRawTargets` can tell a trusted value apart from a raw one); the
// stash property is deleted either way. A value present but NOT carrying the
// token (a mismatch) is an attacker-authored raw HTML attribute forging the
// stash's property name — dropped, never resolved, same as an unrecognized
// MDX-passthrough marker.
//
// A completely MISSING token (`token === undefined`, as opposed to a
// mismatched one) means `rehypeProtectTrustedIds` never ran for this
// compile — a wiring bug, not an attack — and that case cannot be told apart
// from "every remaining stash is legitimate and about to be destroyed"; the
// forgery defense's silent-drop behavior would erase every heading and
// footnote id in the document with no indication why. Throw instead.
function restoreProperty(
  properties: Record<string, unknown>,
  stashKey: string,
  destKey: string,
  token: string | undefined,
  restoredValues: Set<string>,
): void {
  const value = properties[stashKey];
  if (typeof value !== "string") {
    return;
  }
  if (token === undefined) {
    throw new Error(
      `rehypeRestoreTrustedIds found a "${stashKey}" stash but no token in file.data. rehypeProtectTrustedIds must run earlier in the same rehypePlugins array, before rehype-raw, and rehypeRestoreTrustedIds must run right after rehypeSanitizeCoderDocs (see mdx-config.ts) — one of the two is missing or out of order. Restoring without the token would silently discard every heading and footnote id in the document.`,
    );
  }
  const marker = `${token}:`;
  if (value.startsWith(marker)) {
    const restored = value.slice(marker.length);
    properties[destKey] = restored;
    restoredValues.add(restored);
  }
  delete properties[stashKey];
}

function restoreTrustedProperties(
  node: HastNode,
  token: string | undefined,
  restoredValues: Set<string>,
): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    restoreProperty(properties, TRUSTED_ID_PROP, "id", token, restoredValues);
    restoreProperty(properties, TRUSTED_NAME_PROP, "name", token, restoredValues);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) restoreTrustedProperties(child, token, restoredValues);
  }
}

// Pass 3: clobber-prefixing is a fixed, deterministic transform
// (`bare -> prefix + bare`), so a raw id/name can land EXACTLY on a value
// fumadocs itself already assigned — e.g. a raw `<div id="fn-1">` prefixes to
// `user-content-fn-1`, identical to the id GFM's footnote handling gives the
// real footnote (PR #74 review, round 2). Left alone, the document would
// carry two elements with the same id, and which one a browser's
// fragment/`getElementById` lookup lands on depends on DOM order — handing
// the attacker the trusted element's incoming links without the rewrite pass
// even being involved.
//
// Trusted ids/names are NEVER changed: `claimed` starts pre-seeded with every
// value `restoreTrustedProperties` just restored. The FIRST raw target for a
// given bare value is re-prefixed (`user-content-` again, repeated as
// needed) until its value is not already claimed, then that value is itself
// claimed AND cached by bare form; every LATER raw target sharing the same
// bare value reuses the cached value directly rather than being re-prefixed
// again itself.
//
// That "first claim wins, rest reuse it" rule is load-bearing, not just an
// optimization (round 3 review, D2/D3): naively re-deriving and re-claiming a
// fresh value per occurrence made N raw duplicates of one bare id
// (`<div id="d">` repeated) balloon to ids of length `prefixLength * N` each —
// quadratic output size from a linear number of duplicate, otherwise-inert
// ids. Reusing the cached value keeps every duplicate at the SAME short id
// (matching `main`'s existing behavior for plain duplicate ids: harmless,
// `document.getElementById` returns the first), keeps output size linear, and
// makes the fragment-rewrite map (built from this function's return value)
// point at that one shared value — the first element in tree order, matching
// how a browser resolves a duplicate id — instead of whichever occurrence
// happened to be collected last. It also fixes the `id` vs `name` fragment
// precedence for free: if `<div id="x">` is collected before `<a name="x">`,
// the `<a>`'s `name` reuses the div's already-claimed `id` value, so a
// `#fragment` rewrite lands on the same string an id lookup would find first
// per the HTML standard, rather than inverting that precedence.
function dedupeRawTargets(
  rawTargets: RawTarget[],
  prefix: string,
  claimed: Set<string>,
): Map<string, string> {
  const rawTargetsByBare = new Map<string, string>();
  for (const target of rawTargets) {
    let finalValue = rawTargetsByBare.get(target.bare);
    if (finalValue === undefined) {
      finalValue = `${prefix}${target.bare}`;
      while (claimed.has(finalValue)) {
        finalValue = `${prefix}${finalValue}`;
      }
      claimed.add(finalValue);
      rawTargetsByBare.set(target.bare, finalValue);
    }
    (target.node.properties as Record<string, unknown>)[target.key] = finalValue;
  }
  return rawTargetsByBare;
}

// Pass 4, AFTER trusted ids are restored and raw collisions are repaired:
// every `id`/`name` in the tree now — heading, footnote, other trusted
// content, and raw HTML alike — is a live, genuine fragment target. Note that
// this is NOT a set of globally unique values: `dedupeRawTargets` only makes
// each raw-HTML id/name unique against trusted ids and against the other raw
// bare values, and deliberately lets raw duplicates of one bare value share a
// single id; trusted ids (headings, footnotes) are never deduplicated at all
// and may repeat, exactly as they do on `main`. Uniqueness is not what this
// set is for — it is used to decide whether a link needs rewriting at all,
// and rewriting a link that already resolves is exactly how a colliding raw
// id could hijack it (Critical finding, PR #74 review).
function collectLiveTargets(node: HastNode, out: Set<string>): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    if (typeof properties.id === "string") out.add(properties.id);
    if (isNameFragmentTarget(node) && typeof properties.name === "string") out.add(properties.name);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectLiveTargets(child, out);
  }
}

// Pass 5: rewrite `href="#bare"` to `#prefixed` only when `bare` no longer
// resolves to anything (dangling) and `prefixed` does. A `bare` that still
// resolves — to a heading, a footnote, or any other live target — is left
// alone even though a raw id/name also clobber-prefixed toward that bare
// form, so an attacker cannot redirect an already-working link toward their
// own colliding element; `dedupeRawTargets` already moved that element to a
// non-colliding id/name of its own.
//
// The empty fragment (`href="#"`) is never rewritten. It is not a dangling
// link: browsers resolve a bare `#` to the top of the document, so it always
// "works". An empty raw `id=""` clobbers to a bare value of `""` and so DOES
// enter `rawTargetsByBare` (it must, for the collision repair above), and the
// bare `""` naturally never appears in `liveTargets` — without this guard the
// mere presence of a `<div id="">` anywhere on the page would retarget every
// back-to-top link on it to `#user-content-` (round 4 review, N1).
function rewriteDanglingFragmentLinks(
  node: HastNode,
  rawTargetsByBare: Map<string, string>,
  liveTargets: Set<string>,
): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    const href = properties.href;
    if (typeof href === "string" && href.startsWith("#") && href.length > 1) {
      const bare = href.slice(1);
      const prefixed = rawTargetsByBare.get(bare);
      if (prefixed !== undefined && !liveTargets.has(bare) && liveTargets.has(prefixed)) {
        properties.href = `#${prefixed}`;
      }
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children)
      rewriteDanglingFragmentLinks(child, rawTargetsByBare, liveTargets);
  }
}

// Registered bare, immediately after `rehypeSanitizeCoderDocs`, in
// `mdx-config.ts`.
export function rehypeRestoreTrustedIds() {
  return (tree: HastNode, file: VFileLike): void => {
    const prefix = USER_CONTENT_PREFIX;

    // Collected BEFORE restoring, while trusted ids/names are still hidden —
    // see collectRawTargets.
    const rawTargets: RawTarget[] = [];
    collectRawTargets(tree, prefix, rawTargets);

    const tokenValue = file.data[TRUSTED_TOKEN_DATA_KEY];
    const token = typeof tokenValue === "string" ? tokenValue : undefined;
    const restoredValues = new Set<string>();
    restoreTrustedProperties(tree, token, restoredValues);

    const rawTargetsByBare = dedupeRawTargets(rawTargets, prefix, restoredValues);

    const liveTargets = new Set<string>();
    collectLiveTargets(tree, liveTargets);

    rewriteDanglingFragmentLinks(tree, rawTargetsByBare, liveTargets);
  };
}
