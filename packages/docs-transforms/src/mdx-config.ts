import { remarkSteps } from "fumadocs-core/mdx-plugins";
import type { DefaultMDXOptions } from "fumadocs-mdx/config";
import rehypeRaw from "rehype-raw";
import {
  MDX_PASSTHROUGH_TYPES,
  rehypeSanitizeCoderDocs,
} from "./mdx-plugins/rehype-sanitize-coder-docs";
import { rehypeStepTocNumbers } from "./mdx-plugins/rehype-step-toc-numbers";
import { remarkCoderTabs } from "./mdx-plugins/remark-coder-tabs";
import { remarkConditionalContent } from "./mdx-plugins/remark-conditional-content";
import { remarkDetailsAccordion } from "./mdx-plugins/remark-details-accordion";
import { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts";

// A node emitted by `remarkConditionalContent` for a conditional block. Its
// children are visible only to deployments the gate admits.
function isGate(node: { type: string; name?: string | null }): boolean {
  return (
    (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") && node.name === "Gate"
  );
}

// Fumadocs' own default element visibility, restated because its stringifier
// does not export it and the gate rule below has to fall back to it. Keep in
// step with `defaultStringifier` in fumadocs-core if that list grows.
function defaultElementVisibility(node: { type: string; name?: string | null }):
  | true
  | "children-only" {
  if (node.type !== "mdxJsxFlowElement" && node.type !== "mdxJsxTextElement") return true;
  switch (node.name) {
    case "File":
    case "TypeTable":
    case "Callout":
    case "Card":
      return true;
    default:
      return "children-only";
  }
}

/**
 * The Coder docs MDX pipeline for `fumadocs-mdx`, shared by every consumer app
 * so a `source.config.ts` only has to spread it into `defineConfig`:
 *
 *   import { defineConfig, defineDocs } from "fumadocs-mdx/config";
 *   import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
 *   export default defineConfig({ mdxOptions: coderMdxOptions });
 *
 * Typed as `DefaultMDXOptions` (from `fumadocs-mdx/config`), which is the object
 * arm of `defineConfig`'s `mdxOptions` field, so the annotation guarantees the
 * spread above type-checks. The pipeline is pinned here rather than inherited
 * from a framework default because the corpus renders as a static export at
 * parity with how GitHub displays it.
 */
export const coderMdxOptions: DefaultMDXOptions = {
  // Rewrite GitHub-style alerts (`> [!NOTE]`) into `Callout`, `<div class="tabs">`
  // blocks into `Tabs`/`Tab`, and `<details>`/`<summary>` into `Accordions`, all
  // before the default plugins (structure/TOC) and the rehype stage so downstream
  // sees the rewritten tree. Tabs runs before the accordion pass so a tabs block
  // inside a `<details>` is converted first, then wrapped. `remarkSteps`
  // (fumadocs-core) groups consecutive `## Title [step]` headings into a numbered
  // structure; the `[step]` markers are baked into the synced source by
  // `normalizeStepHeadings`, so no custom step plugin runs here.
  remarkPlugins: (v) => [
    // Conditional-content gates run first so the structural plugins below,
    // which recurse into children, still convert callouts/tabs inside a gate.
    remarkConditionalContent,
    remarkGithubCallouts,
    remarkCoderTabs,
    remarkDetailsAccordion,
    remarkSteps,
    ...v,
  ],
  // Doc images are copied into the bundle and referenced by root-absolute paths
  // (/images/...). Disable Fumadocs' remark-image, which otherwise reads every
  // image to inject width/height and hard-fails on any missing file; images
  // render as plain <img> and the bundle is served unoptimized.
  remarkImageOptions: false,
  // Keep gated content out of the search index. Fumadocs' structure pass walks
  // the whole tree, so without this the text inside a `Gate` is extracted like
  // any other paragraph and every reader can find premium-only prose in search,
  // on a page where the gate itself renders nothing. The index is built once at
  // build time and served to every deployment, so it cannot be gated per
  // reader: it follows the same fail-closed rule as the components and omits
  // gated content entirely (DOCS-774). The trade-off is that gated content is
  // not searchable even on a deployment entitled to see it.
  remarkStructureOptions: {
    // Treating a gate as an indivisible "leaf" is what makes the structure walk
    // skip its subtree instead of descending into the children.
    mdxTypes: (node) => isGate(node) || !node.children || node.children.length === 0,
    stringify: {
      // `false` drops the element and its children from the extracted text.
      // Everything else keeps Fumadocs' default visibility.
      filterElement: (node) => (isGate(node) ? false : defaultElementVisibility(node)),
    },
  },
  // The corpus is emitted as plain Markdown (.md), which Fumadocs compiles with
  // NO JSX/expression parsing and by default DROPS raw HTML blocks (the corpus
  // has <table>, <details>, etc.). Keep raw HTML and parse it with rehype-raw so
  // those render like GitHub shows them.
  remarkRehypeOptions: { allowDangerousHtml: true },
  rehypePlugins: (v) => [
    // Fumadocs injects MDX ESM/expression nodes (frontmatter exports, TOC,
    // structuredData) even for .md files; rehype-raw must pass those through
    // untouched instead of trying to serialise them as HTML. It runs first so
    // the code highlighter sees a clean tree.
    [
      rehypeRaw,
      {
        // The sanitizer preserves exactly these node types; sharing the list
        // means a type added to one side cannot silently be deleted by the
        // other (the sanitizer drops node types it does not recognize).
        passThrough: [...MDX_PASSTHROUGH_TYPES],
      },
    ],
    // Sanitize the raw HTML that rehype-raw just reparsed, before the default
    // plugins run. It strips <script>/<iframe>, event-handler attributes, inline
    // `style`, and `javascript:` URLs while leaving the passed-through MDX nodes
    // (Tabs/Accordions/Callout, plus Fumadocs' ESM/TOC nodes) intact. Placed
    // before Shiki (in the default `...v`) so the highlighter's own inline token
    // styles are added afterward and survive, and before rehypeStepTocNumbers,
    // which normalizes the `data-fd-step` this schema deliberately preserves.
    rehypeSanitizeCoderDocs,
    // rehype-raw reparses the tree and turns the numeric `data-fd-step` that
    // `remarkSteps` set into a camelCased string, which makes the default
    // `rehypeToc` drop step numbers from the TOC. Restore it to a number before
    // the default plugins (which include `rehypeToc`) run.
    rehypeStepTocNumbers,
    ...v,
  ],
  // The corpus uses code-fence languages Shiki does not bundle (env, caddyfile,
  // promql, output, none, url, ...). Without a fallback, Shiki throws a hard
  // error and fails the whole build; a fallback renders unknown fences as plain
  // text. `lazy` (the default) loads recognised languages on demand.
  rehypeCodeOptions: {
    lazy: true,
    fallbackLanguage: "text",
    themes: { light: "github-light", dark: "github-dark" },
  },
};
