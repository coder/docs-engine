/**
 * The Next route modules behind the plain-text channel: a version's per-page
 * markdown twins, its `llms.txt`, and its `llms-full.txt`.
 *
 * A twin is served at its page's own URL with `.md` appended to the page path
 * (any trailing slash dropped), which no route can generate: this route file and the page catch-all
 * resolve the same paths, and a route segment cannot match on an extension.
 * The twins are generated under `MARKDOWN_DIR` and the consuming app's build
 * relocates them; `markdownTwinUrl` is the URL that step produces.
 *
 * A consumer's route file re-exports one of these and nothing else, so the
 * rendering lives in `llms.ts` (pure functions, unit tested) and the page
 * enumeration lives here, over the same Fumadocs sources the page route reads.
 * That is what keeps the per-version build honest: each `next build` pass
 * compiles one version's content, so the other versions' sources are empty and
 * contribute no paths, exactly as for the page route.
 *
 * Two shapes of route, because a version prefix has to come first in the URL
 * (`/v2.36/...`), so the router resolves the version from the leading segment
 * and reads the file from that version's own archive prefix. The root-served
 * `latest` version has no prefix segment at all, so its routes cannot be the
 * same route files as the prefixed versions'.
 *
 * `output: "export"` then adds one rule that shapes the rest: a dynamic route
 * must generate at least one path in every build, or the export fails. Either
 * shape is legitimately empty in some build — the prefixed routes in a
 * root-only single-version build and in the stitched build's `latest` pass,
 * the root routes in every other pass and in a non-root publish — so each
 * carries a filler path, described at `rootTwinParams` and `aliasParams`.
 */
import type { DocVersion, DocsProduct } from "@coder/docs-config";
import { stripCodeTitle } from "@coder/docs-config";
import { versionUrlPrefix } from "@coder/docs-manifest/version-segment";
import {
  LLMS_CONTENT_TYPE,
  type LlmsFullEntry,
  type LlmsIndexEntry,
  type LlmsSectionLink,
  MARKDOWN_CONTENT_TYPE,
  MARKDOWN_DIR,
  type MarkdownTwinPage,
  markdownTwinSlug,
  pageSlugFromTwin,
  renderLlmsFull,
  renderLlmsIndex,
  renderPageMarkdown,
} from "./llms.js";
import { pagesInUrlOrder } from "./page-order.js";
import type { DocsSource } from "./types.js";
import { versionPrefix } from "./version-routing.js";

/** A Next route handler module for a route with dynamic params. */
export interface LlmsRouteModule<Params> {
  GET: (request: Request, context: { params: Promise<Params> }) => Promise<Response>;
  generateStaticParams: () => Params[];
}

/** A Next route handler module for a route with a fixed path. */
export interface LlmsStaticRouteModule {
  GET: () => Promise<Response>;
}

/** Params of the markdown-twin route at the site root. */
export interface MarkdownTwinParams {
  slug?: string[];
}

/** Params of the markdown-twin route under a version prefix. */
export interface VersionedMarkdownTwinParams extends MarkdownTwinParams {
  version: string;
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
   * Whether the page links these files carry end in a slash, matching the
   * host's Next `trailingSlash` setting.
   *
   * @defaultValue `true`
   */
  trailingSlash?: boolean;
  /**
   * Heading of `llms.txt` and `llms-full.txt`, before the version label.
   *
   * @defaultValue `"Coder documentation"`
   */
  siteTitle?: string;
  /**
   * Top-level folders of the root version that get their own `llms.txt` and
   * `llms-full.txt` under the folder's route, such as another product's docs.
   * Their pages leave the root files, and the root `llms.txt` links to each
   * section's file instead. Their markdown twins are unchanged.
   */
  sections?: readonly LlmsSection[];
}

/** A top-level folder served as its own `llms.txt` and `llms-full.txt`. */
export interface LlmsSection {
  /** The folder's route segment, such as `code-server`. */
  slug: string;
  /** The heading of the section's files and of its link in the root `llms.txt`. */
  title: string;
  /** One line on what the section covers. */
  description: string;
}

/** A product with its own top-level route as an llms section. */
export function llmsSectionFor(product: DocsProduct): LlmsSection {
  if (!product.route) throw new Error(`${product.label} has no route of its own`);
  return {
    slug: product.route,
    title: `${product.label} documentation`,
    description: product.description,
  };
}

/** One version's pages, as these routes see them. */
interface Scope {
  /** The version's URL prefix segments (`[]` at the site root). */
  prefix: string[];
  /** The version's label, for the index heading. */
  label?: string;
  /** The version's source, or undefined when this build compiled none. */
  source?: DocsSource;
  /** Top-level folders whose pages this scope's index files leave out. */
  exclude?: readonly string[];
  /** The one section this scope's index files cover. */
  section?: LlmsSection;
}

type SourcePage = ReturnType<DocsSource["getPages"]>[number];

const DEFAULT_SITE_TITLE = "Coder documentation";

/** The root page's twin, the one path every version is certain to have. */
const ROOT_TWIN_SLUG = markdownTwinSlug([]);

/**
 * Plain text, never HTML, with `nosniff`: these bodies are compiled from the
 * untrusted coder/coder corpus, and a browser that decided to render one as
 * HTML would execute whatever markup a page happens to contain.
 *
 * The static export is served with the same pair pinned by `vercel.json` (and,
 * on the archive path, by the publish index), since an export keeps only a
 * route handler's body; these headers are what `next dev` and any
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
  return scope?.source ? pagesInUrlOrder(scope.source) : [];
}

const inSection = (page: SourcePage, slug: string): boolean => page.slugs[0] === slug;

/** Whether any page of a source sits under a routed product's route; never true for Coder itself. */
export function sourceHasProduct(source: DocsSource, product: DocsProduct): boolean {
  const { route } = product;
  return route !== undefined && source.getPages().some((page) => inSection(page, route));
}

/** The pages a scope's `llms.txt` and `llms-full.txt` list, which its twins do not narrow. */
function listedPagesOf(scope: Scope | undefined): SourcePage[] {
  const section = scope?.section;
  const exclude = scope?.exclude ?? [];
  return pagesOf(scope).filter((page) =>
    section ? inSection(page, section.slug) : !exclude.some((slug) => inSection(page, slug)),
  );
}

function sectionLinks(scope: Scope, sections: readonly LlmsSection[]): LlmsSectionLink[] {
  const pages = pagesOf(scope);
  return sections
    .filter((section) => scope.exclude?.includes(section.slug))
    .filter((section) => pages.some((page) => inSection(page, section.slug)))
    .map((section) => ({
      title: section.title,
      url: `/${[...scope.prefix, section.slug, "llms.txt"].join("/")}`,
      description: section.description,
    }));
}

function titleOf(scope: Scope, siteTitle: string): string {
  if (scope.section) return scope.section.title;
  return scope.label ? `${siteTitle} (${scope.label})` : siteTitle;
}

function descriptionOf(scope: Scope, siteTitle: string, basePath: string): string {
  if (scope.section) {
    const root = [basePath, ...scope.prefix, scope.section.slug].join("/");
    return `${scope.section.description} Every page below is also served as Markdown at its own URL with .md appended in place of any trailing slash, and ${root}/llms-full.txt holds all of them in one file.`;
  }
  const root = [basePath, ...scope.prefix].join("/");
  const subject = scope.label ? `${siteTitle}, ${scope.label}` : siteTitle;
  return `${subject}. Every page below is also served as Markdown at its own URL with .md appended in place of any trailing slash (a version's root page at index.md), and ${root}/llms-full.txt holds all of them in one file.`;
}

/**
 * A page's title for these outputs. The sync injects a `title` into every
 * page's frontmatter (falling back to the manifest and then the body's H1),
 * so the fallback here only keeps a page that somehow has none from being
 * published under a bare `#`. A code title's wrapping backticks are stripped:
 * this is a plain-text channel, not rich UI (refer to `isCodeTitle` in
 * `@coder/docs-config`).
 */
function titleFor(page: SourcePage): string {
  return stripCodeTitle(page.data.title ?? page.url);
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

/**
 * The paths the root markdown-twin route generates: the root version's twins,
 * or — when this build compiled no root version — the root page's twin alone,
 * which then answers 404.
 *
 * `output: "export"` refuses a dynamic route that generates nothing, and the
 * stitched build runs one pass per version: every pass but the `latest` one
 * has an empty root source, as does every non-root single-version publish. The
 * filler is a path a full build produces anyway, so the export's file set is
 * the same either way (the stitch parity check compares exactly that), and
 * `latest` is stitched last, so the real twin is what ends up in `out/`.
 */
function rootTwinParams(scope: Scope | undefined): string[][] {
  const slugs = twinSlugs(scope);
  return slugs.length > 0 ? slugs : [ROOT_TWIN_SLUG];
}

// Next percent-encodes dynamic params during static generation, so the
// `@v2.36.4` prefix arrives as `%40v2.36.4`; a malformed sequence stays as-is (it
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
    generateStaticParams: () => rootTwinParams(scope()).map((slug) => ({ slug })),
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
): LlmsStaticRouteModule {
  return {
    GET: async () => {
      const current = scope();
      // No pages means this build compiled no such version: 404, rather than
      // an index of nothing that a later build pass would have to overwrite.
      if (!current || listedPagesOf(current).length === 0) return notFound();
      const siteTitle = options.siteTitle ?? DEFAULT_SITE_TITLE;
      const basePath = options.basePath ?? "";
      return textResponse(
        renderLlmsIndex({
          title: titleOf(current, siteTitle),
          description: descriptionOf(current, siteTitle, basePath),
          pages: listedPagesOf(current).map(indexEntry),
          sections: sectionLinks(current, options.sections ?? []),
          basePath,
          trailingSlash: options.trailingSlash,
        }),
        LLMS_CONTENT_TYPE,
      );
    },
  };
}

function fullRoute(
  scope: () => Scope | undefined,
  options: LlmsRoutesOptions,
): LlmsStaticRouteModule {
  return {
    GET: async () => {
      const current = scope();
      if (!current || listedPagesOf(current).length === 0) return notFound();
      // One page at a time, not `Promise.all`: with the real corpus each
      // version's bodies total several megabytes, and materializing every
      // one before the join put three copies of that in the prerender
      // worker at once. This build is already the memory-bound step.
      const entries: LlmsFullEntry[] = [];
      for (const page of listedPagesOf(current)) entries.push(await fullEntry(page));
      return textResponse(
        renderLlmsFull(entries, options.basePath, options.trailingSlash),
        LLMS_CONTENT_TYPE,
      );
    },
  };
}

/**
 * The three route modules for a single-source site served at the root (the
 * offline export): the markdown twins, `llms.txt`, and `llms-full.txt`.
 */
export function createLlmsRoutes(source: DocsSource, options: LlmsRoutesOptions = {}) {
  const scope = (): Scope => ({ prefix: [], source, exclude: sectionSlugs(options) });
  return {
    markdown: markdownRoute(scope),
    index: indexRoute(scope, options),
    full: fullRoute(scope, options),
    section: sectionRoutes(scope, options),
  };
}

function sectionSlugs(options: LlmsRoutesOptions): string[] {
  return (options.sections ?? []).map((section) => section.slug);
}

/** A configured section's `llms.txt` and `llms-full.txt`, over the root scope's pages. */
function sectionRoutes(rootScope: () => Scope | undefined, options: LlmsRoutesOptions) {
  return (slug: string) => {
    const section = options.sections?.find((candidate) => candidate.slug === slug);
    if (!section) throw new Error(`no llms section "${slug}" is configured`);
    const scope = (): Scope | undefined => {
      const root = rootScope();
      return root && { prefix: root.prefix, source: root.source, section };
    };
    return { index: indexRoute(scope, options), full: fullRoute(scope, options) };
  };
}

const versionParam = (version: DocVersion): string => versionPrefix(version)[0] as string;

/**
 * The six route modules for a multi-version site: the three at the site root,
 * serving the `latest` version, and the three under a `[version]` segment,
 * serving every other version.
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

  const latestVersion = (): DocVersion | undefined => versions.find((version) => version.latest);
  const rootScope = (): Scope | undefined => {
    const latest = latestVersion();
    return latest ? { ...scopeFor(latest), exclude: sectionSlugs(options) } : undefined;
  };

  /** The non-root versions the one `[version]` segment can address. */
  const prefixed = (): DocVersion[] =>
    versions.filter((version) => !version.latest && versionPrefix(version).length === 1);

  /**
   * The `v<id>` segment of the root version, which the router accepts as an
   * alias for the site root (it strips the mainline's own prefix and reads the
   * root-laid-out key). Only ever an alias, never where a link points.
   *
   * It is also what keeps the prefixed routes from generating nothing: they
   * would otherwise be empty in a root-only single-version build and in the
   * stitched build's `latest` pass, which `output: "export"` refuses. The
   * alias is generated unconditionally so the export's file set does not
   * depend on which version a pass compiled, and it resolves to the root
   * scope, so the files it writes carry the root version's own content.
   */
  const aliasSegment = (): string | undefined => {
    const latest = latestVersion();
    if (!latest || latest.id.includes("/")) return undefined;
    return versionUrlPrefix(latest.id);
  };

  const scopeByParam = (raw: string): Scope | undefined => {
    const segment = decodeParam(raw);
    if (segment === aliasSegment()) return rootScope();
    const match = prefixed().find((version) => versionPrefix(version)[0] === segment);
    return match ? scopeFor(match) : undefined;
  };

  /**
   * Whether the prefixed routes need the alias at all: only when no version
   * this pass compiled can supply a path of its own, which `output: "export"`
   * would refuse.
   *
   * True of the stitched build's `latest` pass and of a root-only
   * single-version build; false of the monolithic build and of every non-root
   * pass, each of which has a real prefixed version to emit. Making it
   * conditional is what keeps the stitched export's file set equal to the
   * monolithic one: neither ends up carrying the root version's own prefix,
   * since the stitch drops the copies the `latest` pass still has to emit.
   * `scopeByParam` still resolves the alias, which is a routing question, not
   * an export one.
   */
  const aliasNeeded = (): boolean =>
    prefixed().every((version) => pagesOf(scopeFor(version)).length === 0);

  /** Every `[version]` segment these routes serve: the alias and the rest. */
  const versionSegments = (): string[] => {
    const alias = aliasNeeded() ? aliasSegment() : undefined;
    return [...(alias ? [alias] : []), ...prefixed().map(versionParam)];
  };

  /**
   * The index-file paths the prefixed routes generate: one per version whose
   * pages this build compiled, plus the root version's alias when this pass
   * compiled none of them and the route would otherwise emit nothing.
   *
   * A version this pass did not compile must not appear: the stitch overlays
   * the passes in order, so a file emitted from an empty source would replace
   * the real one a later pass wrote. The alias is safe precisely because it
   * belongs to `latest`, which is stitched last.
   */
  const aliasParams = (): VersionedLlmsIndexParams[] => {
    const alias = aliasNeeded() ? aliasSegment() : undefined;
    return [
      ...(alias ? [{ version: alias }] : []),
      ...prefixed()
        .filter((version) => pagesOf(scopeFor(version)).length > 0)
        .map((version) => ({ version: versionParam(version) })),
    ];
  };

  return {
    markdown: markdownRoute(rootScope),
    index: indexRoute(rootScope, options),
    full: fullRoute(rootScope, options),
    section: sectionRoutes(rootScope, options),
    versionedMarkdown: {
      generateStaticParams: () =>
        versionSegments().flatMap((version) => {
          const scope = scopeByParam(version);
          // The alias contributes only the root page's twin: every other root
          // twin is already served unprefixed, and the router reaches all of
          // them through the alias by stripping the prefix.
          const slugs = version === aliasSegment() ? [ROOT_TWIN_SLUG] : twinSlugs(scope);
          return slugs.map((slug) => ({ version, slug }));
        }),
      GET: async (request, context) => {
        const { version, slug } = await context.params;
        return markdownRoute(() => scopeByParam(version)).GET(request, {
          params: Promise.resolve({ slug }),
        });
      },
    } satisfies LlmsRouteModule<VersionedMarkdownTwinParams>,
    versionedIndex: {
      generateStaticParams: aliasParams,
      GET: async (_request, context) => {
        const { version } = await context.params;
        return indexRoute(() => scopeByParam(version), options).GET();
      },
    } satisfies LlmsRouteModule<VersionedLlmsIndexParams>,
    versionedFull: {
      generateStaticParams: aliasParams,
      GET: async (_request, context) => {
        const { version } = await context.params;
        return fullRoute(() => scopeByParam(version), options).GET();
      },
    } satisfies LlmsRouteModule<VersionedLlmsIndexParams>,
  };
}
