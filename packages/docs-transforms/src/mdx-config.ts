import {
  DOC_STATE_IDS,
  type ReleaseSchedule,
  type StaticDocsRenderContext,
} from "@coder/docs-config";
import { remarkHeading, remarkSteps } from "fumadocs-core/mdx-plugins";
import { pageSchema } from "fumadocs-core/source/schema";
import type { DefaultMDXOptions } from "fumadocs-mdx/config";
import rehypeRaw from "rehype-raw";
import { z } from "zod";
import { rehypeEmojiIcons } from "./mdx-plugins/rehype-emoji-icons.js";
import { type ImageSizes, rehypeImageSize } from "./mdx-plugins/rehype-image-size.js";
import {
  MDX_PASSTHROUGH_TYPES,
  rehypeProtectTrustedIds,
  rehypeRestoreTrustedIds,
  rehypeSanitizeCoderDocs,
} from "./mdx-plugins/rehype-sanitize-coder-docs.js";
import { rehypeSafeCodeLanguage } from "./mdx-plugins/rehype-safe-code-language.js";
import { rehypeTaskListLabels } from "./mdx-plugins/rehype-task-list-labels.js";
import { remarkClassicHeadingIds } from "./mdx-plugins/remark-classic-heading-ids.js";
import { remarkCoderCards } from "./mdx-plugins/remark-coder-cards.js";
import { remarkCoderTabs } from "./mdx-plugins/remark-coder-tabs.js";
import {
  DEFAULT_PREMIUM_CALLOUT,
  assertLinkPrefix,
  remarkConditionalContent,
} from "./mdx-plugins/remark-conditional-content.js";
import { remarkDetailsAccordion } from "./mdx-plugins/remark-details-accordion.js";
import { remarkExcludeExperimentalFromSearch } from "./mdx-plugins/remark-exclude-experimental-from-search.js";
import { remarkGithubCallouts } from "./mdx-plugins/remark-github-callouts.js";
import { remarkReleasesTable } from "./mdx-plugins/remark-releases-table.js";
import { type ReplaceSource, ownReplaceSource } from "./mdx-plugins/source-edit.js";
import { remarkTwinBasePath } from "./mdx-plugins/remark-twin-base-path.js";
import { remarkSafeHeadingIds } from "./mdx-plugins/remark-safe-heading-ids.js";
import { isSeoTitle } from "./seo-title.js";

export { DEFAULT_PREMIUM_CALLOUT };
export type { ImageDimensions, ImageSizes } from "./mdx-plugins/rehype-image-size.js";

// The docs collections' `postprocess.includeProcessedMarkdown` value, which
// carries a Next `basePath` into the Markdown twins' own links.
export { processedMarkdownOptions, twinHref } from "./processed-markdown.js";

/**
 * `fumadocs-mdx`'s `defineDocs` validates every page's frontmatter against
 * `pageSchema` (title/description/icon/full/_openapi) before this pipeline's
 * remark plugins ever see it; a zod object schema silently drops keys it does
 * not declare. `premium_callout`, `experiments`, `source_url`, `source_path`,
 * and `toc_depth` are the sync's frontmatter (see `@coder/docs-build`'s
 * sync), so without this extension `remarkConditionalContent` would always
 * see the first two as absent: every page's premium callout would silently
 * fall back to the default copy and every experimental block would silently
 * display its flag id instead of its name. Each app's
 * `defineDocs({ docs: { schema: coderPageSchema } })` keeps them.
 *
 * `source_url` is the page's own file upstream, which the sync records when
 * it is given a source-link resolver, and `source_path` is that file's
 * repo-relative path; the page's "Edit on GitHub" link is built from the two.
 *
 * `toc_depth` is the deepest heading level the rendered page's "On this page"
 * list shows (the page factories in `@coder/docs-next` default it to 3, h2
 * and h3): an integer from 2 to 6, and nothing else. Unlike the string fields
 * below, it is held to that contract here as well as in the sync, because
 * the value is used arithmetically at render time and has no safe fallback
 * of its own; a bad one fails the page's frontmatter validation the way a
 * wrong `title` type does, instead of emptying the list.
 *
 * `state` is the page's manifest `state` list (`["premium"]`, `["beta"]`,
 * ...), which the article renders as pills. Held to
 * the known values here as well as in the sync, for the same reason as
 * `toc_depth`: an unknown value has no label or colour to fall back to.
 *
 * `nav_title` is a page's tree label when it differs from `title`; refer to
 * `DocsPageData.nav_title` in `@coder/docs-next` for when the sync writes it.
 *
 * `seo_title` is a page's whole document `<title>` when a sync's `seoTitles`
 * gives it one; held to `isSeoTitle` here as in the sync.
 *
 * The other fields are declared looser than the sync's own contract
 * (non-empty, at most 1000 characters for `premium_callout`; known flag ids
 * for `experiments`, both validated in `@coder/docs-build`'s sync): validation
 * belongs to the sync, which can name the offending file in its report; this
 * schema exists only to keep the keys from being stripped before the remark
 * plugins run. A stricter schema here would instead fail the whole Next
 * build with an opaque fumadocs frontmatter error, for content the plugin
 * already degrades safely on (an empty `premium_callout` falls back to
 * `DEFAULT_PREMIUM_CALLOUT`).
 */
export const coderPageSchema = pageSchema.extend({
  premium_callout: z.string().optional(),
  experiments: z.record(z.string(), z.string()).optional(),
  source_url: z.string().optional(),
  source_path: z.string().optional(),
  toc_depth: z.number().int().min(2).max(6).optional(),
  state: z.array(z.enum(DOC_STATE_IDS)).optional(),
  nav_title: z.string().optional(),
  seo_title: z.string().refine(isSeoTitle).optional(),
});

type RemarkPluginList = Parameters<Extract<DefaultMDXOptions["remarkPlugins"], Function>>[0];

// Fumadocs' default remark plugins with `remarkSafeHeadingIds` placed right
// after `remarkHeading`. Throws when the default list has no `remarkHeading`,
// so a Fumadocs change that moves it fails the build, not the guard.
function withSafeHeadingIds(defaults: RemarkPluginList): RemarkPluginList {
  // By name: the app's own copy of fumadocs-core is not always the instance
  // this package imports, so the function identity can differ.
  const isHeading = (plugin: unknown) =>
    typeof plugin === "function" && plugin.name === remarkHeading.name;
  const at = defaults.findIndex((entry) => isHeading(Array.isArray(entry) ? entry[0] : entry));
  if (at === -1) {
    throw new Error("@coder/docs-transforms: remarkHeading is missing from the default plugins");
  }
  return [...defaults.slice(0, at + 1), remarkSafeHeadingIds, ...defaults.slice(at + 1)];
}

// Fail closed: our `replaceSource` is silently ignored by another fumadocs-core copy.
function resolveReplaceSource(
  defaults: RemarkPluginList,
  passed: ReplaceSource | undefined,
): ReplaceSource {
  if (passed) return passed;
  // By identity, so a renamed or minified foreign copy fails closed too.
  const ours = defaults.some(
    (entry) => (Array.isArray(entry) ? entry[0] : entry) === remarkHeading,
  );
  if (!ours) {
    throw new Error(
      "@coder/docs-transforms: fumadocs-mdx's default plugins don't include this package's remarkHeading, so it runs against another copy of fumadocs-core; pass that copy's `replaceSource` (from fumadocs-core/mdx-plugins/stringifier) to createCoderMdxOptions",
    );
  }
  return ownReplaceSource;
}

export interface CoderMdxOptionsInput {
  /**
   * Compile conditional content against a fixed context. The public site and
   * the offline export pass `STATIC_DOCS_RENDER_CONTEXT`; the in-product build
   * omits it and resolves the context in the browser.
   */
  renderContext?: StaticDocsRenderContext;
  /**
   * Root-absolute prefix for the two links the conditional-content plugin
   * injects (the licensing link in the default premium callout and the
   * feature-stages link on an experimental block). Every corpus link is
   * prefixed at sync time; these two are added afterwards, so the compile has
   * to be told the same prefix or they leave the version being read.
   *
   * Empty (the default) for a surface served at the site root — the offline
   * export, the in-product embed, and the public site's `latest` version.
   * A non-latest version passes its own prefix (`"/v2.29"`). Must be empty or
   * start with `"/"` with no trailing slash; anything else throws here rather
   * than shipping a build of broken links.
   */
  linkPrefix?: string;
  /**
   * Intrinsic size of each local image, keyed by served path
   * (`/images/x.png`), as the sync reports it in `SyncResult.imageSizes`.
   * Every `<img>` whose source is listed gets the `width`/`height` it lacks,
   * so the page reserves the image's box before it loads. Unlisted images
   * render as before.
   */
  imageSizes?: ImageSizes;
  /**
   * The site's base path (`DOCS_BASE_PATH`), which every root-relative URL in
   * a page's Markdown twin and `llms-full.txt` carries. Next applies its own
   * `basePath` to the links a page renders, but the twin is taken in the
   * remark phase and never passes through that. Empty means none.
   */
  basePath?: string;
  /**
   * The host's Next `trailingSlash` setting, which the page links in a
   * Markdown twin follow so a reader collects no 308. Defaults to true.
   */
  trailingSlash?: boolean;
  /**
   * The `replaceSource` of the fumadocs-core copy `fumadocs-mdx` runs against,
   * which edits the Markdown twin and the search records. Pass the app's own
   * import when it can resolve another copy than this package does; the
   * pipeline throws when fumadocs-mdx's defaults come from another copy and
   * none was passed, since those edits would otherwise be dropped silently.
   */
  replaceSource?: ReplaceSource;
  /**
   * The release schedule fetched at build time, rendered as the Releases
   * page's `ReleasesTable`. Without one the page's fallback renders instead.
   */
  releaseSchedule?: ReleaseSchedule | null;
  /**
   * Where `ReleasesTable` refreshes the schedule in the browser (the router's
   * `/releases.json` under the site's base path). Omit where there is no
   * router, such as the offline export.
   */
  releaseScheduleUrl?: string;
}

/**
 * Build the Coder docs MDX pipeline for `fumadocs-mdx`, shared by every
 * consumer app so a `source.config.ts` only has to spread it into
 * `defineConfig`:
 *
 *   import { defineConfig, defineDocs } from "fumadocs-mdx/config";
 *   import { createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
 *   export default defineConfig({ mdxOptions: createCoderMdxOptions({ renderContext }) });
 *
 * Typed as `DefaultMDXOptions` (from `fumadocs-mdx/config`), which is the object
 * arm of `defineConfig`'s `mdxOptions` field, so the annotation guarantees the
 * spread above type-checks. The pipeline is pinned here rather than inherited
 * from a framework default because the corpus renders as a static export at
 * parity with how GitHub displays it.
 */
export function createCoderMdxOptions({
  renderContext,
  linkPrefix = "",
  imageSizes,
  basePath = "",
  trailingSlash = true,
  replaceSource: passedReplaceSource,
  releaseSchedule,
  releaseScheduleUrl,
}: CoderMdxOptionsInput = {}): DefaultMDXOptions {
  // Validate eagerly, at config-load time: `remarkPlugins` is a callback the
  // bundler invokes later, so a bad value would otherwise surface as a stack
  // trace deep inside the MDX build instead of at the `source.config.ts` line
  // that set it.
  assertLinkPrefix(linkPrefix);
  return {
    // Rewrite GitHub-style alerts (`> [!NOTE]`) into `Callout`, `<div class="tabs">`
    // blocks into `Tabs`/`Tab`, and `<details>`/`<summary>` into `Accordions`, all
    // before the default plugins (structure/TOC) and the rehype stage so downstream
    // sees the rewritten tree. Tabs runs before the accordion pass so a tabs block
    // inside a `<details>` is converted first, then wrapped. Cards runs before
    // both, so their div tags are gone before tabs and accordions balance theirs;
    // a cards block inside either container still converts, since both recurse
    // into their children. `remarkSteps`
    // (fumadocs-core) groups consecutive `## Title [step]` headings into a numbered
    // structure; the `[step]` markers are baked into the synced source by
    // `normalizeStepHeadings`, so no custom step plugin runs here.
    remarkPlugins: (v) => {
      const replaceSource = resolveReplaceSource(v, passedReplaceSource);
      const twinPlugins: RemarkPluginList =
        basePath === "" && trailingSlash
          ? []
          : [[remarkTwinBasePath, { basePath, trailingSlash, replaceSource }]];
      return [
        // Conditional-content annotations run first so the structural plugins
        // below, which recurse into children, still convert callouts/tabs
        // inside them.
        [
          remarkConditionalContent,
          { context: renderContext, linkPrefix, replaceSource, basePath, trailingSlash },
        ],
        [remarkReleasesTable, { schedule: releaseSchedule, refreshUrl: releaseScheduleUrl }],
        // Before anything rewrites a heading, so each keeps its classic id.
        remarkClassicHeadingIds,
        [remarkGithubCallouts, { replaceSource }],
        // Before cards, which turn their link nodes into JSX the twin cannot see.
        ...twinPlugins,
        remarkCoderCards,
        remarkCoderTabs,
        remarkDetailsAccordion,
        remarkSteps,
        // A runtime `Experimental` block is hidden unless its flag is on, so its
        // text must not be searchable by everyone.
        remarkExcludeExperimentalFromSearch,
        ...withSafeHeadingIds(v),
      ];
    },
    // Doc images are copied into the bundle and referenced by root-absolute paths
    // (/images/...). Disable Fumadocs' remark-image, which otherwise reads every
    // image to inject width/height and hard-fails on any missing file; images
    // render as plain <img> and the bundle is served unoptimized.
    remarkImageOptions: false,
    // The engine has its own tab syntax; Fumadocs' fence `tab`/`tab-group` meta would
    // persist the author-chosen group as a raw browser storage key.
    remarkCodeTabOptions: false,
    // No author-chosen ids: `## Title [#id]` would emit any string, bare, as an
    // element id. Heading ids come from the title's slug alone.
    remarkHeadingOptions: { customId: false },
    // The corpus is emitted as plain Markdown (.md), which Fumadocs compiles with
    // NO JSX/expression parsing and by default DROPS raw HTML blocks (the corpus
    // has <table>, <details>, etc.). Keep raw HTML and parse it with rehype-raw so
    // those render like GitHub shows them.
    remarkRehypeOptions: { allowDangerousHtml: true },
    rehypePlugins: (v) => [
      // Runs before rehype-raw, while raw HTML in the corpus is still an
      // unparsed string: every element already in the tree at this point (a
      // heading with its remarkHeading-assigned id, a GFM footnote link/section
      // already namespaced by remark-rehype) is therefore trusted, not
      // author-controlled raw HTML. Stashes their id/name so the clobber
      // protection rehypeSanitizeCoderDocs applies below only ever touches
      // ids/names that actually came from raw HTML. See that plugin's module
      // for the full explanation.
      rehypeProtectTrustedIds,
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
      // styles are added afterward and survive, and before Fumadocs' `rehypeToc`,
      // which reads the step number from the `data-fd-step` this schema
      // deliberately preserves.
      rehypeSanitizeCoderDocs,
      // Restores the ids/names rehypeProtectTrustedIds stashed (now that
      // clobber-prefixing has already run and can no longer touch them),
      // re-prefixes any raw id/name whose clobber-prefixed value landed on a
      // trusted one by coincidence, or on a different raw bare value's already-
      // claimed one, so no raw-HTML element ends up sharing an id or name with
      // a trusted element or with a different raw bare value — then rewrites
      // an in-page `#fragment` link that targeted a raw id/name to its new
      // `user-content-` form, but only when the bare fragment would otherwise
      // dangle, so a colliding raw id/name can never hijack a link that
      // already resolves to a heading, footnote, or other trusted target.
      // Markdown heading ids (slugs of the title; the explicit `[#id]` syntax
      // is off) are NOT deduplicated by any of this: a heading may duplicate a
      // generated footnote id or another heading, or emit a bare id with no
      // `user-content-` prefix at all — out of scope here since deduping a
      // trusted id would change the anchor content already links to.
      rehypeRestoreTrustedIds,
      // After the sanitizer, which admits width/height on img.
      [rehypeImageSize, { sizes: imageSizes }],
      // Runs after the sanitizer above: it injects <svg>/<path>, neither of
      // which is in hast-util-sanitize's schema, so this must run once that
      // pass is done rewriting the tree, not before.
      rehypeEmojiIcons,
      // After the sanitizer, which does not admit <label>.
      rehypeTaskListLabels,
      // Before the highlighter in `...v`: see the plugin for the Shiki failure.
      rehypeSafeCodeLanguage,
      ...v,
    ],
    // The corpus uses code-fence languages Shiki does not bundle (env, caddyfile,
    // promql, output, none, url, ...). Without a fallback, Shiki throws a hard
    // error and fails the whole build; a fallback renders unknown fences as plain
    // text. `lazy` (the default) loads recognised languages on demand.
    rehypeCodeOptions: {
      lazy: true,
      fallbackLanguage: "text",
      // Only inline code ending in `{:lang}` is highlighted; plain inline code stays plain.
      inline: "tailing-curly-colon",
      themes: { light: "github-light-high-contrast", dark: "github-dark-default" },
    },
  };
}

/** The runtime pipeline: conditional content resolves in the browser. */
export const coderMdxOptions: DefaultMDXOptions = createCoderMdxOptions();
