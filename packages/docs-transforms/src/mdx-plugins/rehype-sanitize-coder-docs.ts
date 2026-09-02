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
//   - `clobber` is DISABLED, deliberately: ids in this tree come from trusted
//     plugins, not just raw HTML — fumadocs' remarkHeading assigns heading ids
//     at the remark stage, and GFM footnotes arrive already namespaced as
//     `user-content-fn-*` by remark-rehype. GitHub-style `user-content-`
//     prefixing rewrites those while every `#fragment` href, TOC entry, and
//     externally shared deep link keeps the bare form — breaking all of them in
//     a static export that (unlike GitHub) ships no anchor-resolving script,
//     and double-prefixing footnotes. The DOM-clobbering risk this accepts is
//     an author-controlled `id` shadowing a window/document property; the
//     corpus is first-party and PR-reviewed, and the docs pages run only their
//     own bundle. Revisit if docs ever share a live DOM with dashboard scripts.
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
  clobber: [],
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
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "dataCond", "dataFeature"],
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
