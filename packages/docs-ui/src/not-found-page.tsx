import { SearchButton } from "./search-button.js";

/**
 * The 404 artwork, coder.com's `404-bg` backdrop, shipped by `@coder/docs-theme`
 * under `assets/brand/` and copied to the app's `public/brand/` by the sync,
 * beside the screenshot backdrops `brand.css` references. Root-relative; a host
 * under a base path prefixes it (`prefixAssetPath`).
 */
export const NOT_FOUND_ARTWORK_PATH = "/brand/404-bg.webp";

/**
 * The shared not-found page body: the coder.com 404 backdrop with the status
 * code over it, then the heading, one sentence, and the two ways out (the
 * docs home and the search dialog). It is the content only; the host frames it
 * as a docs page (`NotFoundDocsPage` in `@coder/docs-next` puts it in fumadocs'
 * page container inside the docs shell, so a miss keeps the sidebar and the
 * nav). `homeHref` and `imageSrc` arrive finished, base path and version
 * prefix applied, because this package never imports `next/*` and cannot know
 * either.
 */
export function NotFoundPage({
  homeHref,
  imageSrc,
  homeLabel = "Go to the docs home",
}: {
  /** Where "Go to the docs home" points: the version's root page. */
  homeHref: string;
  /** The artwork's served URL (`NOT_FOUND_ARTWORK_PATH`, base path applied). */
  imageSrc: string;
  homeLabel?: string;
}) {
  return (
    <div data-not-found="" className="flex w-full flex-col gap-8">
      <section
        aria-hidden="true"
        className="relative flex aspect-[16/7] w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-fd-border bg-black text-white"
      >
        <img
          src={imageSrc}
          alt=""
          className="absolute inset-0 size-full object-cover"
          decoding="async"
          fetchPriority="high"
        />
        <span className="relative font-mono text-[clamp(5rem,18vw,12rem)] font-light leading-none tracking-[-0.05em]">
          404
        </span>
      </section>
      <div className="flex flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight text-fd-foreground">Page not found</h1>
        <p className="text-fd-muted-foreground">
          The page you are looking for does not exist at this address, or it moved. It may live at a
          different path in another version of the docs.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <a
            href={homeHref}
            className="rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground transition-colors hover:bg-fd-primary/90"
          >
            {homeLabel}
          </a>
          <SearchButton className="inline-flex items-center rounded-lg border border-fd-border bg-fd-secondary px-4 py-2 text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground" />
        </div>
      </div>
    </div>
  );
}
