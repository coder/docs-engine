/**
 * The Next route modules behind the plain-text channel: a version's per-page
 * markdown twins under `llms.mdx/`, its `llms.txt`, and its `llms-full.txt`.
 *
 * A consumer's route file re-exports one of these and nothing else, so the
 * rendering lives in `llms.ts` (pure functions, unit tested) and the page
 * enumeration lives here, over the same Fumadocs sources the page route reads.
 * That is what keeps the per-version build honest: each `next build` pass
 * compiles one version's content, so the other versions' sources are empty and
 * contribute no routes, exactly as for the page route.
 */
import type { DocVersion } from "@coder/docs-config";
import {
  LLMS_CONTENT_TYPE,
  type LlmsFullEntry,
  type LlmsIndexEntry,
  MARKDOWN_CONTENT_TYPE,
  MARKDOWN_DIR,
  type MarkdownTwinPage,
  markdownTwinSlug,
  pageSlugFromTwin,
  renderLlmsFull,
  renderLlmsIndex,
  renderPageMarkdown,
} from "./llms.js";
import type { DocsSource } from "./types.js";
import { versionPrefix } from "./version-routing.js";

/** A Next route handler module: what a consumer's `route.ts` re-exports. */
export interface LlmsRouteModule<Params> {
  GET: (request: Request, context: { params: Promise<Params> }) => Promise<Response>;
  generateStaticParams: () => Params[];
}

/** Params of the markdown-twin route at the site root. */
export interface MarkdownTwinParams {
  slug?: string[];
}

/** Params of the markdown-twin route under a version prefix. */
export interface VersionedMarkdownTwinParams extends MarkdownTwinParams {
  version: string;
}

/**
 * Params of the two index routes at the site root. Both are declared as
 * optional catch-alls whose only generated param is the empty slug, so the
 * route emits `/llms.txt` exactly when this build compiled the root version's
 * pages: a plain static route would also emit an empty file from every build
 * that has no root version (each non-root single-version publish, and each
 * non-latest pass of the stitched build).
 */
export interface LlmsIndexParams {
  slug?: string[];
}

/** Params of the two index routes under a version prefix. */
export interface VersionedLlmsIndexParams {
  version: string;
}

export interface LlmsRoutesOptions {
  /**
   * Base path the site is served under, prefixed onto every URL these files
   * carry (the page links in `llms.txt`, the section headings in
   * `llms-full.txt`). Normalized by `normalizeBasePath`.
   */
  basePath?: string;
  /**
   * Heading of `llms.txt` and `llms-full.txt`, before the version label.
   *
   * @defaultValue `"Coder documentation"`
   */
  siteTitle?: string;
}

/** One version's pages, as these routes see them. */
interface Scope {
  /** The version's URL prefix segments (`[]` at the site root). */
  prefix: string[];
  /** The version's label, for the index heading. */
  label?: string;
  /** The version's source, or undefined when this build compiled none. */
  source?: DocsSource;
}

type SourcePage = ReturnType<DocsSource["getPages"]>[number];

const DEFAULT_SITE_TITLE = "Coder documentation";

/**
 * Plain text, never HTML, with `nosniff`: these bodies are compiled from the
 * untrusted coder/coder corpus, and a browser that decided to render one as
 * HTML would execute whatever markup a page happens to contain.
 *
 * The static export is served with the same pair pinned by `vercel.json` (and,
 * on the archive path, by the publish index), since a `next build --export`
 * keeps only a route handler's body; these headers are what `next dev` and any
 * server-rendered host answer with.
 */
function textResponse(body: string, contentType: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType, "x-content-type-options": "nosniff" },
  });
}

function notFound(): Response {
  return textResponse("Not found\n", LLMS_CONTENT_TYPE, 404);
}

function pagesOf(scope: Scope | undefined): SourcePage[] {
  return scope?.source ? scope.source.getPages() : [];
}

function titleOf(scope: Scope, siteTitle: string): string {
  return scope.label ? `${siteTitle} (${scope.label})` : siteTitle;
}

function descriptionOf(scope: Scope, siteTitle: string, basePath: string): string {
  const root = [basePath, ...scope.prefix].join("/");
  const subject = scope.label ? `${siteTitle}, ${scope.label}` : siteTitle;
  return `${subject}. Every page below is also served as Markdown under ${root}/${MARKDOWN_DIR}/, and ${root}/llms-full.txt holds all of them in one file.`;
}

/**
 * A page's title for these outputs. The sync injects a `title` into every
 * page's frontmatter (falling back to the manifest and then the body's H1), so
 * the fallback here only keeps a page that somehow has none from being
 * published under a bare `#`.
 */
function titleFor(page: SourcePage): string {
  return page.data.title ?? page.url;
}

/** A page as `renderPageMarkdown` reads it. */
function twinPage(page: SourcePage): MarkdownTwinPage {
  return { data: { title: titleFor(page), getText: page.data.getText } };
}

function indexEntry(page: SourcePage): LlmsIndexEntry {
  const entry: LlmsIndexEntry = { title: titleFor(page), url: page.url };
  if (page.data.description) entry.description = page.data.description;
  return entry;
}

async function fullEntry(page: SourcePage): Promise<LlmsFullEntry> {
  const twin = await renderPageMarkdown(twinPage(page));
  // The twin's own H1 is the page title, which `renderLlmsFull` re-states
  // together with the page URL; hand it the body alone.
  const [, ...body] = twin.split("\n\n");
  return { title: titleFor(page), url: page.url, markdown: body.join("\n\n") };
}

/**
 * The twin slugs of a scope's pages, refusing two pages that would be served
 * from one file. Only a page routed exactly `index` could collide (with the
 * version's own root page, whose twin is `index.md`), which no corpus has
 * produced; a build that does must fail rather than publish one page's
 * markdown at another page's URL.
 */
function twinSlugs(scope: Scope | undefined): string[][] {
  const slugs = pagesOf(scope).map((page) => markdownTwinSlug(page.slugs));
  const seen = new Set<string>();
  for (const slug of slugs) {
    const key = slug.join("/");
    if (seen.has(key)) {
      throw new Error(`two pages share the markdown twin ${MARKDOWN_DIR}/${key}`);
    }
    seen.add(key);
  }
  return slugs;
}

// Next percent-encodes dynamic params during static generation, so the
// `@2.36` prefix arrives as `%402.36`; a malformed sequence stays as-is (it
// matches no version either way). Same rule as `resolveSlug`'s.
function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function markdownRoute(scope: () => Scope | undefined): LlmsRouteModule<MarkdownTwinParams> {
  return {
    generateStaticParams: () => twinSlugs(scope()).map((slug) => ({ slug })),
    GET: async (_request, context) => {
      const { slug } = await context.params;
      const pageSlug = pageSlugFromTwin(slug);
      const page = pageSlug && scope()?.source?.getPage(pageSlug);
      if (!page) return notFound();
      return textResponse(await renderPageMarkdown(twinPage(page)), MARKDOWN_CONTENT_TYPE);
    },
  };
}

function indexRoute(
  scope: () => Scope | undefined,
  options: LlmsRoutesOptions,
): LlmsRouteModule<LlmsIndexParams> {
  return {
    generateStaticParams: () => (pagesOf(scope()).length > 0 ? [{ slug: [] }] : []),
    GET: async () => {
      const current = scope();
      if (!current) return notFound();
      const siteTitle = options.siteTitle ?? DEFAULT_SITE_TITLE;
      const basePath = options.basePath ?? "";
      return textResponse(
        renderLlmsIndex({
          title: titleOf(current, siteTitle),
          description: descriptionOf(current, siteTitle, basePath),
          pages: pagesOf(current).map(indexEntry),
          basePath,
        }),
        LLMS_CONTENT_TYPE,
      );
    },
  };
}

function fullRoute(
  scope: () => Scope | undefined,
  options: LlmsRoutesOptions,
): LlmsRouteModule<LlmsIndexParams> {
  return {
    generateStaticParams: () => (pagesOf(scope()).length > 0 ? [{ slug: [] }] : []),
    GET: async () => {
      const current = scope();
      if (!current) return notFound();
      const entries = await Promise.all(pagesOf(current).map(fullEntry));
      return textResponse(renderLlmsFull(entries, options.basePath), LLMS_CONTENT_TYPE);
    },
  };
}

/**
 * The three route modules for a single-source site served at the root (the
 * offline export): the markdown twins, `llms.txt`, and `llms-full.txt`.
 */
export function createLlmsRoutes(source: DocsSource, options: LlmsRoutesOptions = {}) {
  const scope = (): Scope => ({ prefix: [], source });
  return {
    markdown: markdownRoute(scope),
    index: indexRoute(scope, options),
    full: fullRoute(scope, options),
  };
}

/**
 * The six route modules for a multi-version site: the three at the site root,
 * serving the `latest` version, and the three under a `[version]` segment,
 * serving every other version.
 *
 * The split is forced by the URL shape. A version prefix has to come first
 * (`/@2.36/llms.mdx/...`), before the literal `llms.mdx`, so the router
 * resolves the version from the leading segment and reads the file from that
 * version's own archive prefix — and the root-served `latest` version has no
 * prefix segment at all, so its routes cannot be the same route files.
 *
 * A version whose id contains a slash (a branch preview, `nick/my-branch`)
 * spans several URL segments and so cannot be served by the one `[version]`
 * segment; its pages still render, without markdown twins.
 */
export function createVersionedLlmsRoutes(
  options: {
    versions: DocVersion[];
    /** Resolve a version id to its source, as `createVersionedDocs` does. */
    source: (versionId: string) => DocsSource | undefined;
  } & LlmsRoutesOptions,
) {
  const { versions, source } = options;
  const scopeFor = (version: DocVersion): Scope => ({
    prefix: versionPrefix(version),
    label: version.label,
    source: source(version.id),
  });

  const rootScope = (): Scope | undefined => {
    const latest = versions.find((version) => version.latest);
    return latest ? scopeFor(latest) : undefined;
  };

  const prefixed = (): DocVersion[] =>
    versions.filter((version) => !version.latest && versionPrefix(version).length === 1);

  const scopeByParam = (raw: string): Scope | undefined => {
    const segment = decodeParam(raw);
    const match = prefixed().find((version) => versionPrefix(version)[0] === segment);
    return match ? scopeFor(match) : undefined;
  };

  // Only versions whose pages this build compiled: a pass that held a
  // version's content aside must not emit that version's index files from an
  // empty source, or the stitch would overlay the real ones with them.
  const prefixedWithPages = (): DocVersion[] =>
    prefixed().filter((version) => pagesOf(scopeFor(version)).length > 0);

  const versionParam = (version: DocVersion): string => versionPrefix(version)[0] as string;

  return {
    markdown: markdownRoute(rootScope),
    index: indexRoute(rootScope, options),
    full: fullRoute(rootScope, options),
    versionedMarkdown: {
      generateStaticParams: () =>
        prefixed().flatMap((version) =>
          twinSlugs(scopeFor(version)).map((slug) => ({ version: versionParam(version), slug })),
        ),
      GET: async (request, context) => {
        const { version, slug } = await context.params;
        return markdownRoute(() => scopeByParam(version)).GET(request, {
          params: Promise.resolve({ slug }),
        });
      },
    } satisfies LlmsRouteModule<VersionedMarkdownTwinParams>,
    versionedIndex: {
      generateStaticParams: () =>
        prefixedWithPages().map((version) => ({ version: versionParam(version) })),
      GET: async (request, context) => {
        const { version } = await context.params;
        return indexRoute(() => scopeByParam(version), options).GET(request, {
          params: Promise.resolve({}),
        });
      },
    } satisfies LlmsRouteModule<VersionedLlmsIndexParams>,
    versionedFull: {
      generateStaticParams: () =>
        prefixedWithPages().map((version) => ({ version: versionParam(version) })),
      GET: async (request, context) => {
        const { version } = await context.params;
        return fullRoute(() => scopeByParam(version), options).GET(request, {
          params: Promise.resolve({}),
        });
      },
    } satisfies LlmsRouteModule<VersionedLlmsIndexParams>,
  };
}
