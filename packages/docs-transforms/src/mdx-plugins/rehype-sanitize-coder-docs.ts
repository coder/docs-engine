// Sanitize the raw HTML that `rehype-raw` reparses out of the `.md` corpus,
// without touching the MDX nodes our own remark plugins and Fumadocs inject.
//
// The pipeline sets `allowDangerousHtml` and runs `rehype-raw`, which turns raw
// HTML strings from the corpus (`<table>`, `<img>`, and anything else an author
// wrote) into real hast element nodes. Nothing downstream sanitizes them, so a
// literal `<script>`, `<iframe>`, `<img onerror=...>`, inline `style`, or a
// `javascript:` href would survive into the prerendered static HTML and run in
// the browser. This plugin closes that hole by running `hast-util-sanitize`
// over exactly those reparsed element subtrees.
//
// The subtlety is that `rehype-raw` also passes through MDX nodes:
// `remark-coder-tabs`, `remark-details-accordion`, and `remark-github-callouts`
// emit `mdxJsxFlowElement` (Tabs/Tab/Accordions/Accordion/Callout), and Fumadocs
// injects `mdxjsEsm`/expression nodes for frontmatter, the TOC, and structured
// data. `hast-util-sanitize` does not understand those node types and silently
// drops them, which would delete every tab, accordion, and callout and break the
// exports. Those nodes are produced by our own trusted code (never by attacker
// HTML: in `.md` mode raw HTML can only ever become plain hast elements, never
// an MDX/JSX/expression node), so the walk below preserves them and recurses
// into their children, sanitizing only the hast elements it finds inside.

import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import type { HastNode } from "./rehype-step-toc-numbers";

// Node types that `rehype-raw` passes through and that `hast-util-sanitize`
// cannot handle. Preserve the node itself and recurse into its children.
const MDX_PASSTHROUGH = new Set([
  "mdxjsEsm",
  "mdxFlowExpression",
  "mdxTextExpression",
  "mdxJsxFlowElement",
  "mdxJsxTextElement",
]);

// GitHub's schema is the baseline (the corpus is meant to render "like GitHub
// shows it"), adjusted for this codebase:
//
//   - `video` is added: the docs embed screencasts. Its `src`/`poster` stay
//     protocol-checked (http/https or scheme-less/relative), so a `javascript:`
//     source is still rejected.
//   - `class`/`id` keep GitHub's restrictive defaults: `className` is dropped on
//     everything except code (syntax highlighting), and `id` is namespaced with
//     `user-content-`. Restrictive until testing shows a corpus construct that
//     needs more, then the allowlist can grow.
//   - Inline `style` stays stripped (not in any allowlist): the docs should not
//     rely on inline styles, and it is a common injection vector.
//   - `data-fd-step` is allowed so the numbered-steps TOC keeps its numbers;
//     this plugin runs before `rehypeStepTocNumbers`, which normalizes it.
//
// defaultSchema is treated as immutable: every field this overrides is rebuilt
// as a fresh array/object rather than mutated in place.
export const coderSanitizeSchema: Schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "video"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "dataFdStep"],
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
  },
  protocols: {
    ...defaultSchema.protocols,
    poster: ["http", "https"],
  },
};

// `hast-util-sanitize` accepts a hast node; the loose `HastNode` used across
// these plugins is cast to it at the single call site below.
type SanitizeInput = Parameters<typeof sanitize>[0];

function sanitizeChildren(children: HastNode[], schema: Schema): HastNode[] {
  const out: HastNode[] = [];
  for (const node of children) {
    if (MDX_PASSTHROUGH.has(node.type)) {
      // Trusted MDX node: keep it, sanitize any hast elements nested inside it.
      if (Array.isArray(node.children)) {
        node.children = sanitizeChildren(node.children, schema);
      }
      out.push(node);
      continue;
    }
    if (node.type === "element" || node.type === "text" || node.type === "comment") {
      // `sanitize` returns a fresh subtree: the node itself when allowed, or a
      // `root` wrapper (whose children are the kept content) when the node is
      // stripped or unwrapped. Splice the wrapper's children back in so the
      // result stays a valid child list.
      const clean = sanitize(node as unknown as SanitizeInput, schema) as unknown as HastNode;
      if (clean.type === "root" && Array.isArray(clean.children)) {
        out.push(...clean.children);
      } else {
        out.push(clean);
      }
    }
    // Anything else (a stray `raw` or `doctype`) is dropped: after `rehype-raw`
    // the tree holds only elements, text, and the passed-through MDX nodes, so
    // an unexpected node must not be serialized unsanitized.
  }
  return out;
}

// Unified attacher. Used bare (`rehypeSanitizeCoderDocs`) it applies
// `coderSanitizeSchema`; `[rehypeSanitizeCoderDocs, schema]` overrides it.
export function rehypeSanitizeCoderDocs(schema: Schema = coderSanitizeSchema) {
  return (tree: HastNode): void => {
    if (Array.isArray(tree.children)) {
      tree.children = sanitizeChildren(tree.children, schema);
    }
  };
}
