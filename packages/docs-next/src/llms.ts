/**
 * The docs site's plain-text channel: a post-rendered markdown twin for every
 * page, plus the two `llms.txt` index files a version publishes beside its
 * pages.
 *
 * Everything here is pure string work over a Fumadocs source, so the route
 * handlers in the consumer apps stay three lines each and both apps (and the
 * tests) share one implementation.
 *
 * Every output is plain text: `text/markdown; charset=utf-8` for a page twin,
 * `text/plain; charset=utf-8` for `llms.txt` and `llms-full.txt`, always with
 * `X-Content-Type-Options: nosniff`. The corpus these are compiled from is
 * untrusted, so nothing may render them as HTML; refer to the "Security: the
 * corpus is untrusted" section of `packages/docs-transforms/README.md`.
 */
import { normalizeBasePath } from "./version-routing.js";

/**
 * The staging directory the twin routes generate into. A Next route segment
 * cannot match on a file extension, so no route can emit a page's twin beside
 * the page itself; the routes write here and a post-build step relocates each
 * file to the URL `markdownTwinUrl` names.
 */
export const MARKDOWN_DIR = "llms.mdx";

/** Content type of a page's markdown twin. */
export const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";

/** Content type of `llms.txt` and `llms-full.txt`. */
export const LLMS_CONTENT_TYPE = "text/plain; charset=utf-8";

/**
 * The slug, under `MARKDOWN_DIR`, a page slug's twin is generated at: the
 * page's own segments with `.md` appended to the last one, and `index.md` for
 * a version's root page. The relocation step keeps that shape, so it is also
 * the tail of the twin's published URL.
 *
 * The extension is what makes a twin per page possible at all under
 * `output: "export"`. A route handler exports to a file at its exact route, so
 * the extensionless form fumadocs itself uses (`/llms.mdx/admin`) collides on
 * disk with the twin of every page beneath it (`/llms.mdx/admin/users` needs
 * `admin` to be a directory). With the extension, `admin.md` sits beside the
 * `admin/` directory instead, the same way the relocated twin sits beside the
 * page's own directory.
 */
export function markdownTwinSlug(slug: readonly string[] = []): string[] {
  if (slug.length === 0) return ["index.md"];
  return [...slug.slice(0, -1), `${slug[slug.length - 1]}.md`];
}

/**
 * The inverse of `markdownTwinSlug`: the page slug a twin request names, or
 * undefined when the path is not a twin (no `.md`, or nothing at all).
 */
export function pageSlugFromTwin(twin: readonly string[] = []): string[] | undefined {
  const last = twin[twin.length - 1];
  if (last === undefined || !last.endsWith(".md")) return undefined;
  const head = twin.slice(0, -1);
  const base = last.slice(0, -".md".length);
  if (head.length === 0 && base === "index") return [];
  return [...head, base];
}

/**
 * The root-relative URL of a page's markdown twin: the page's own URL with
 * `.md` in place of the trailing slash, and `index.md` for a version's root
 * page, all under `basePath`.
 *
 * The version prefix (`versionPrefix`; `[]` at the site root) comes first, so
 * the router resolves the version from the leading version segment exactly as
 * it does for a page request and serves the twin from that version's own
 * archive prefix.
 */
export function markdownTwinUrl(
  prefix: readonly string[],
  slug: readonly string[] = [],
  basePath?: string,
): string {
  const base = normalizeBasePath(basePath);
  return `${base}/${[...prefix, ...markdownTwinSlug(slug)].join("/")}`;
}

/**
 * The root-relative URL of one of a version's index files, `llms.txt` or
 * `llms-full.txt`: the version's URL prefix under `basePath`, same ordering as
 * `markdownTwinUrl`.
 */
export function llmsFileUrl(
  prefix: readonly string[],
  file: "llms.txt" | "llms-full.txt",
  basePath?: string,
): string {
  const base = normalizeBasePath(basePath);
  return `${base}/${[...prefix, file].join("/")}`;
}

/**
 * The fields `renderPageMarkdown` reads from a page: the frontmatter title and
 * `getText`, which `fumadocs-mdx` adds to every page of a collection built
 * with `postprocess: { includeProcessedMarkdown: true }`.
 */
export interface MarkdownTwinPage {
  data: {
    title: string;
    getText?: (type: "raw" | "processed") => Promise<string>;
  };
}

/** A page as `llms.txt` lists it. */
export interface LlmsIndexEntry {
  title: string;
  /** The page's root-relative URL from the loader, without the base path. */
  url: string;
  description?: string;
}

/** A page as `llms-full.txt` inlines it. */
export interface LlmsFullEntry {
  title: string;
  /** The page's root-relative URL from the loader, without the base path. */
  url: string;
  /** The page's post-rendered markdown body, without a title heading. */
  markdown: string;
}

/** The body of a page's markdown twin: its title as an H1, then the page. */
export async function renderPageMarkdown(page: MarkdownTwinPage): Promise<string> {
  return `# ${page.data.title}\n\n${await processedMarkdown(page)}`;
}

/**
 * Corpus-controlled text on one line: any run of whitespace, a newline in a
 * frontmatter description included, collapsed to a single space.
 *
 * `llms.txt` is one entry per line and compiled from the untrusted corpus, so
 * a description carrying a newline could otherwise write a whole line that
 * reads like another page's entry, pointing wherever it liked.
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The same, as the text of a Markdown link: a `]` would close it early, and a
 * backslash ahead of the escaped bracket would neutralise the escape, so the
 * backslashes are doubled first.
 */
function linkText(text: string): string {
  return oneLine(text).replace(/\\/g, "\\\\").replace(/]/g, "\\]");
}

/**
 * A page's link as the export actually serves it. Both exports are built
 * `trailingSlash: true` and the router redirects a bare page path, so the
 * loader's own URL would cost every reader of this file one 308 per line.
 */
function pageHref(base: string, url: string): string {
  const href = `${base}${url}`;
  return href.endsWith("/") ? href : `${href}/`;
}

/**
 * A version's `llms.txt`, in the llmstxt.org shape: the version's heading, a
 * one-line description, and a `## Pages` list of every page with its
 * description.
 *
 * Links are root-relative and carry `basePath`, so the file is correct
 * wherever the site is mounted (the publisher builds under `/beta-docs`) and
 * needs no origin baked into the build.
 */
export function renderLlmsIndex({
  title,
  description,
  pages,
  sections = [],
  basePath,
}: {
  title: string;
  description: string;
  pages: readonly LlmsIndexEntry[];
  /** Other `llms.txt` files whose pages this one leaves out, each under its own heading. */
  sections?: readonly LlmsSectionLink[];
  basePath?: string;
}): string {
  const base = normalizeBasePath(basePath);
  const lines = [`# ${title}`, "", description, "", "## Pages", ""];
  for (const page of pages) {
    const link = `- [${linkText(page.title)}](${pageHref(base, page.url)})`;
    lines.push(page.description ? `${link}: ${oneLine(page.description)}` : link);
  }
  for (const section of sections) {
    const link = `- [${linkText(section.title)}](${base}${section.url})`;
    lines.push("", `## ${oneLine(section.title)}`, "", `${link}: ${oneLine(section.description)}`);
  }
  return `${lines.join("\n")}\n`;
}

/** A section's own `llms.txt`, as the root `llms.txt` links to it. */
export interface LlmsSectionLink {
  title: string;
  /** The file's root-relative URL, without the base path. */
  url: string;
  description: string;
}

/**
 * A version's `llms-full.txt`: every page's markdown, each under a heading
 * naming the page and its URL, separated by a `---` line.
 *
 * Each entry's `markdown` is the page body alone (not its twin, which already
 * carries an H1), so the heading here is the section's only title.
 */
export function renderLlmsFull(pages: readonly LlmsFullEntry[], basePath?: string): string {
  const base = normalizeBasePath(basePath);
  if (pages.length === 0) return "";
  const sections = pages.map(
    (page) => `# ${oneLine(page.title)} (${pageHref(base, page.url)})\n\n${page.markdown.trim()}\n`,
  );
  return sections.join("\n---\n\n");
}

/**
 * A page's compiled markdown, with surrounding blank lines normalized to one
 * trailing newline. Names the collection option when it is missing rather than
 * letting fumadocs' own message surface from inside a route handler, since an
 * app that forgets it would otherwise publish twins of every page silently.
 */
async function processedMarkdown(page: MarkdownTwinPage): Promise<string> {
  const { getText } = page.data;
  if (!getText) {
    throw new Error(
      `${page.data.title}: this page has no getText(); the docs collection needs postprocess: { includeProcessedMarkdown: true } in source.config.ts`,
    );
  }
  return `${(await getText("processed")).trim()}\n`;
}
