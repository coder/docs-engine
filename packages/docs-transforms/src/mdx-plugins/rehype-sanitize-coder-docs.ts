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
import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import type { HastNode } from "./rehype-step-toc-numbers.js";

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
  tagNames: [...(defaultSchema.tagNames ?? []), "video", "track"],
  attributes: {
    ...defaultSchema.attributes,
    // Conditional-content markers (decision: DOCS-768) are admitted on EVERY
    // element, not just the div/span the authoring convention uses: the
    // theme's backstop rule (`[data-cond],[data-feature]{display:none}`)
    // only works on markers that survive sanitize. Stripping the attribute
    // from a `<span data-cond>` or `<td data-cond>` would keep the content but
    // lose the marker — gating fails OPEN. A stray marker attribute can only
    // ever hide content, never reveal it, so admitting it globally is safe.
    //
    // NOTE: that CSS rule is a visual MITIGATION, not content removal — the
    // gated text still ships in the prerendered HTML, view-source, and
    // structuredData. It is not a gating guarantee; removing gated content
    // from the export at build time is DOCS-829.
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
    // The var marker (also DOCS-768) stays span-scoped: unlike the gating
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
// so the attribute is dropped, never resolved to `id`/`name`), then rewrites
// in-page `#fragment` links that targeted a raw id/name to its new
// `user-content-` form — but ONLY when the bare fragment no longer resolves
// to anything in the fully-restored document. A raw id/name is not the only
// thing that can produce a given bare string: a heading, a GFM footnote, or
// another raw element can too, and a `#fragment` link to one of those already
// works. Rewriting it anyway toward a same-named raw element would silently
// hijack a working link — an attacker picking `id="usage"` to collide with
// `## Usage` would otherwise redirect every `[…](#usage)` link to their own
// element. So the rewrite fires only for a fragment that would otherwise
// dangle: `bare` resolves to nothing, but `user-content-bare` does.

const TRUSTED_ID_PROP = "dataCoderTrustedId";
const TRUSTED_NAME_PROP = "dataCoderTrustedName";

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

// First pass, BEFORE trusted ids are restored: every `id`/`name` still
// sitting in `properties` at this point is a raw-HTML one (trusted ones are
// still hidden under `TRUSTED_ID_PROP`/`TRUSTED_NAME_PROP`), so one that
// starts with the clobber prefix is exactly one `clobber` just rewrote. Maps
// its bare (pre-clobber) form to the prefixed form; `id` and `name` share one
// map since a `#fragment` link can resolve to either.
function collectClobberedRawTargets(node: HastNode, prefix: string, out: Map<string, string>): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    for (const key of ["id", "name"] as const) {
      const value = properties[key];
      if (typeof value === "string" && value.startsWith(prefix) && value.length > prefix.length) {
        out.set(value.slice(prefix.length), value);
      }
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectClobberedRawTargets(child, prefix, out);
  }
}

// Restores one stashed property. A value carrying this run's token is
// trusted and restored; the stash property is deleted either way. A value
// present but NOT carrying the token (a mismatch) is an attacker-authored
// raw HTML attribute forging the stash's property name — dropped, never
// resolved, same as an unrecognized MDX-passthrough marker.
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
    properties[destKey] = value.slice(marker.length);
  }
  delete properties[stashKey];
}

function restoreTrustedProperties(node: HastNode, token: string | undefined): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    restoreProperty(properties, TRUSTED_ID_PROP, "id", token);
    restoreProperty(properties, TRUSTED_NAME_PROP, "name", token);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) restoreTrustedProperties(child, token);
  }
}

// Second pass, AFTER trusted ids are restored: every `id`/`name` in the tree
// now — heading, footnote, other trusted content, and raw HTML alike — is a
// live fragment target. Used to decide whether a link needs rewriting at
// all: rewriting a link that already resolves is exactly how a colliding raw
// id would hijack it (Critical finding, PR #74 review).
function collectLiveTargets(node: HastNode, out: Set<string>): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    if (typeof properties.id === "string") out.add(properties.id);
    if (typeof properties.name === "string") out.add(properties.name);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectLiveTargets(child, out);
  }
}

// Third pass: rewrite `href="#bare"` to `#prefixed` only when `bare` no
// longer resolves to anything (dangling) and `prefixed` does. A `bare` that
// still resolves — to a heading, a footnote, or any other live target — is
// left alone even though a raw id/name also clobber-prefixed to the same
// bare form, so an attacker cannot redirect an already-working link toward
// their own colliding element.
function rewriteDanglingFragmentLinks(
  node: HastNode,
  rawTargetsByBare: Map<string, string>,
  liveTargets: Set<string>,
): void {
  if (node.type === "element" && node.properties) {
    const properties = node.properties as Record<string, unknown>;
    const href = properties.href;
    if (typeof href === "string" && href.startsWith("#")) {
      const bare = href.slice(1);
      const prefixed = rawTargetsByBare.get(bare);
      if (prefixed !== undefined && !liveTargets.has(bare) && liveTargets.has(prefixed)) {
        properties.href = `#${prefixed}`;
      }
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) rewriteDanglingFragmentLinks(child, rawTargetsByBare, liveTargets);
  }
}

// Registered bare, immediately after `rehypeSanitizeCoderDocs`, in
// `mdx-config.ts`.
export function rehypeRestoreTrustedIds() {
  return (tree: HastNode, file: VFileLike): void => {
    const prefix = coderSanitizeSchema.clobberPrefix ?? "user-content-";
    // Collected BEFORE restoring, while trusted ids/names are still hidden —
    // see collectClobberedRawTargets.
    const rawTargetsByBare = new Map<string, string>();
    collectClobberedRawTargets(tree, prefix, rawTargetsByBare);

    const tokenValue = file.data[TRUSTED_TOKEN_DATA_KEY];
    const token = typeof tokenValue === "string" ? tokenValue : undefined;
    restoreTrustedProperties(tree, token);

    const liveTargets = new Set<string>();
    collectLiveTargets(tree, liveTargets);

    rewriteDanglingFragmentLinks(tree, rawTargetsByBare, liveTargets);
  };
}
