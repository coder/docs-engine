/**
 * Options for the post-rendered Markdown snapshot `fumadocs-mdx` keeps when a
 * docs collection sets `postprocess: { includeProcessedMarkdown: ... }`: the
 * string behind `page.data.getText("processed")`, which `@coder/docs-next`
 * serves as a page's Markdown twin and concatenates into `llms-full.txt`.
 *
 * The snapshot is taken in the remark phase, so it is not the tree the page
 * renders from: nothing Next does to a page's links on the way to HTML has
 * happened yet. A Next `basePath` is the one that matters, because Next
 * applies it to `<Link>` hrefs at render time and the snapshot never passes
 * through that. Without the rewrite below, a corpus link that resolves to
 * `/beta-docs/admin/` on the page resolves to `/admin/` in the twin, outside
 * the deployment entirely.
 *
 * Refer to the "Security: the corpus is untrusted" section of this package's
 * README for what the snapshot deliberately does NOT do: it is taken before
 * the rehype stage, so `rehypeSanitizeCoderDocs` has not run over it.
 */
import { defaultHandlers } from "mdast-util-to-markdown";

/** A URL that names something outside this site, left exactly as authored. */
function isExternal(url: string): boolean {
  // A scheme (`https:`, `mailto:`, and anything else), a protocol-relative
  // `//host/path`, or a bare fragment/query. Everything else is either
  // root-relative (rewritten) or document-relative (left alone: the twin sits
  // at a different depth than its page, so a relative link is already the
  // author's problem and prefixing it would not help).
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) || url.startsWith("//");
}

/**
 * A root-relative URL as the export actually serves it: under `basePath`, and
 * with the trailing slash the page routes are built with (`trailingSlash:
 * true`), so a reader of a twin follows a link without collecting a 308.
 *
 * A final segment carrying a `.` is taken to be a file (an image, a `.md`
 * twin) and keeps its exact path; everything else is a page. That is the same
 * page-or-file rule `objectPath` applies in `@coder/docs-manifest`, minus its
 * extensionless `api/search` special case, which no corpus link names.
 *
 * This reaches every link, image, and definition NODE. A URL written inside a
 * raw HTML block (a `<details>` the accordion transform converts) arrives as
 * text, never as a node, and so keeps the form the corpus wrote; the same
 * remark-phase boundary that leaves the corpus's raw HTML unsanitized here.
 *
 * Exported for its own tests; `processedMarkdownOptions` is what callers use.
 */
export function twinHref(basePath: string, url: string): string {
  if (url === "" || url.startsWith("#") || url.startsWith("?")) return url;
  if (!url.startsWith("/") || isExternal(url)) return url;
  const cut = url.search(/[?#]/);
  const path = cut === -1 ? url : url.slice(0, cut);
  const suffix = cut === -1 ? "" : url.slice(cut);
  const last = path.slice(path.lastIndexOf("/") + 1);
  const slashed = path.endsWith("/") || last.includes(".") ? path : `${path}/`;
  return `${basePath}${slashed}${suffix}`;
}

/**
 * The `includeProcessedMarkdown` value a docs collection passes, carrying
 * `basePath` into every URL the snapshot holds.
 *
 * The handlers rewrite a COPY of each node rather than the node itself: this
 * runs inside the remark phase on the same tree that then compiles to the
 * page component, so mutating a node here would move the rendered page's
 * links too — and those already get `basePath` from Next.
 */
export function processedMarkdownOptions(options: { basePath?: string } = {}) {
  const basePath = options.basePath ?? "";
  // Fumadocs' `[#id]` heading syntax is noise to the plain-Markdown readers a twin serves.
  if (basePath === "") return { headingIds: false };
  const href = (url: string) => twinHref(basePath, url);
  return {
    headingIds: false,
    handlers: {
      link: (node: { url: string }, ...rest: unknown[]) =>
        (defaultHandlers.link as (...args: unknown[]) => string)(
          { ...node, url: href(node.url) },
          ...rest,
        ),
      image: (node: { url: string }, ...rest: unknown[]) =>
        (defaultHandlers.image as (...args: unknown[]) => string)(
          { ...node, url: href(node.url) },
          ...rest,
        ),
      // Reference-style links (`[text][id]` with `[id]: /admin` below) carry
      // their URL on the definition, not on the link.
      definition: (node: { url: string }, ...rest: unknown[]) =>
        (defaultHandlers.definition as (...args: unknown[]) => string)(
          { ...node, url: href(node.url) },
          ...rest,
        ),
    },
  };
}
