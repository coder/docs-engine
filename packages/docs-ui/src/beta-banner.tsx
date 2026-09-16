"use client";

import { useMemo, useState } from "react";
import { useVersionsDocument, type VersionsDocumentBanner } from "./versions-document-client.js";

/** What a build knows about the version it is rendering. */
export interface BetaBannerVersion {
  id: string;
  channel?: string;
  root: boolean;
}

const STORAGE_PREFIX = "coder-docs-beta-banner:";
/**
 * The lead sentence when the manifest sets no `message`. Exported so the
 * dismissal key's meaning can be asserted against the text readers actually
 * see rather than a copy of it.
 */
export const DEFAULT_MESSAGE = "Switch back to the classic docs site:";

/** The legacy line for a version id: a tag's `X.Y.Z` collapses to its line `X.Y`. */
function legacyLine(id: string): string {
  const parts = id.split(".");
  return parts.length > 2 ? parts.slice(0, 2).join(".") : id;
}

/**
 * The same page on the legacy site: `${legacyBase}/<slug>` for the mainline,
 * `${legacyBase}/vX.Y/<slug>` otherwise, with no trailing slash (the legacy
 * site's form) and each segment URL-encoded.
 */
export function betaBannerHref(
  legacyBase: string,
  version: BetaBannerVersion,
  slug: string[],
): string {
  const segments = slug.map((segment) => encodeURIComponent(segment));
  if (!version.root) segments.unshift(`v${legacyLine(version.id)}`);
  return segments.length === 0 ? legacyBase : `${legacyBase}/${segments.join("/")}`;
}

/**
 * What the banner's link says: "Coder <id> docs - <title>", naming the page it
 * lands on, or "Coder <id> docs" when the page has no title. The id is the
 * build's own version id verbatim, so a tag reads "Coder 2.36.1 docs" even
 * though `betaBannerHref` sends it to its line — the reader is told which
 * version's page they came from, not which URL the legacy site happens to have.
 */
export function betaBannerLinkText(version: BetaBannerVersion, title: string | null): string {
  const label = `Coder ${version.id} docs`;
  const trimmed = title?.trim();
  return trimmed ? `${label} - ${trimmed}` : label;
}

/**
 * The link's accessible name: the lead sentence and the link text as one
 * string. The lead is a separate node the component hides below `sm`, and the
 * link text alone names a page without saying that following it leaves for the
 * classic site, so a reader who meets the link on its own - from a screen
 * reader's list of links, or from any viewport narrower than `sm` - would
 * otherwise have nothing to tell them where it goes. Contains the visible text
 * verbatim, which is what WCAG's label-in-name rule asks of an `aria-label`
 * and what lets a voice-control reader say what they see.
 */
export function betaBannerLinkLabel(
  message: string,
  version: BetaBannerVersion,
  title: string | null,
): string {
  const lead = message.trim();
  const text = betaBannerLinkText(version, title);
  return lead ? `${lead} ${text}` : text;
}

/**
 * A `legacyBase` this component may safely turn into a link. It guarantees
 * exactly this and no more: the string parses as an absolute URL, its scheme
 * is `https:`, its host is non-empty, it carries no query and no fragment
 * (checked on the raw string too, since `new URL` reports an empty `search`
 * for a bare trailing `?`), no trailing slash, no empty path segment (`//`)
 * after the scheme, and no surrounding whitespace (which `new URL` would trim
 * away silently, masking what the raw value said). Those last three are the
 * shapes `betaBannerHref` would otherwise concatenate a page path onto.
 *
 * It is not a lexical sanitizer: it does not reject control characters or any
 * other character a URL parser accepts, and it pins the scheme and the shape,
 * never the host — a hostile manifest can at most point the link at another
 * https origin, which is the bound the whole guard rests on.
 *
 * The manifest schema enforces the same shape at write time
 * (`packages/docs-manifest/src/items.ts`), but that is a property of one
 * producer, not of the value this component receives over the wire — mirrors
 * `mdx.tsx`'s stance that every href docs-ui renders is checked where it is
 * used, not trusted from its source.
 */
export function isSafeLegacyBase(base: string): boolean {
  if (base !== base.trim() || base.endsWith("/")) return false;
  if (base.includes("?") || base.includes("#")) return false;
  if (base.includes("//", base.indexOf("://") + 3)) return false;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" && url.hostname.length > 0 && url.search === "" && url.hash === ""
  );
}

/** A release line `X.Y` or a tag `X.Y.Z`; the only ids the legacy site has pages for. */
const RELEASE_ID = /^\d+\.\d+(\.\d+)?$/;

/**
 * Enabled banner with a safe link base, on a released line or tag. The id is
 * allowlisted rather than denylisted because `legacyLine` assumes a numeric id
 * and `DocVersion.id` is any non-empty string: a preview version such as `next`
 * would otherwise link at `https://coder.com/docs/vnext/<slug>`, which cannot
 * exist. The channel check is belt and braces for a development build of a
 * release-shaped id.
 */
export function shouldShowBetaBanner(
  banner: VersionsDocumentBanner | null | undefined,
  version: BetaBannerVersion | null,
): boolean {
  if (!banner?.enabled || version === null) return false;
  if (!isSafeLegacyBase(banner.legacyBase)) return false;
  return RELEASE_ID.test(version.id) && version.channel !== "development";
}

/**
 * The dismissal key includes the message the reader saw, so changed wording
 * reappears once. `null` means the manifest set none and the reader saw
 * DEFAULT_MESSAGE, so the key names that text rather than the empty string:
 * editing the default here is a changed message too, and a reader who
 * dismissed the previous default should meet the new one once.
 */
export function betaBannerStorageKey(message: string | null): string {
  return `${STORAGE_PREFIX}${message ?? DEFAULT_MESSAGE}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readDismissed(storage: StorageLike | null, key: string): boolean {
  try {
    return storage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(storage: StorageLike | null, key: string): void {
  try {
    storage?.setItem(key, "1");
  } catch {
    // Storage blocked or full: the banner simply shows again next load.
  }
}

/**
 * The beta banner. Fed at runtime from /versions.json so frozen tag builds
 * never need a rebuild to gain or lose it; the build supplies only its own
 * version and page. Renders nothing while loading, on any failure, when the
 * manifest disables it, on development versions, or after dismissal.
 */
export function BetaBanner({
  versionsUrl,
  version,
  title,
  slug,
  fetchImpl,
  storage,
}: {
  versionsUrl: string;
  version: BetaBannerVersion | null;
  /** The rendering page's title, named in the link; `null` when there is none. */
  title: string | null;
  slug: string[];
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  /**
   * Test seam; production uses window.localStorage, tolerating its absence.
   * Should be a stable reference across renders: an inline object literal
   * changes identity every render, which recomputes the `store` memo below for
   * nothing. Dismissal no longer depends on it — `dismissedKey` survives a
   * recomputed store — so an unstable reference costs work, not correctness.
   */
  storage?: StorageLike | null;
}) {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  const banner = state.status === "ready" ? state.document.banner : null;
  const key = betaBannerStorageKey(banner?.message ?? null);
  // Recomputed only when the `storage` prop identity changes, not on every
  // render: defaultStorage() would otherwise return a fresh window.localStorage
  // reference each call.
  const store = useMemo<StorageLike | null>(
    () => (storage === undefined ? defaultStorage() : storage),
    [storage],
  );
  // Read synchronously during render (not in an effect) so a dismissed
  // banner never paints for a frame before disappearing again. `dismissedKey`
  // records the key that was clicked away this render lifetime; it wins over
  // a fresh storage read for that same document (a `setItem` that silently
  // failed should still hide the banner for the page that clicked it) but is
  // reset — the React-recommended "adjust state during render" pattern, not
  // an effect — whenever a genuinely new document arrives, so a real refetch
  // always re-derives dismissal from storage rather than trusting a stale
  // in-memory flag.
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [lastBanner, setLastBanner] = useState<VersionsDocumentBanner | null>(null);
  if (banner !== lastBanner) {
    setLastBanner(banner);
    setDismissedKey(null);
  }
  const dismissed = dismissedKey === key || (banner !== null && readDismissed(store, key));

  // The `banner === null || version === null` half is redundant with
  // shouldShowBetaBanner above (it already returns false for either) and
  // exists purely so TypeScript narrows both to non-null below; do not
  // delete it as dead code, the typecheck depends on it.
  if (!shouldShowBetaBanner(banner, version) || dismissed || banner === null || version === null) {
    return null;
  }

  const href = betaBannerHref(banner.legacyBase, version, slug);
  const message = banner.message ?? DEFAULT_MESSAGE;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the test suite, this component's accessibility contract, and @coder/docs-theme's layout-offset rule (`body:has([data-top-banner] > [role="region"])` in index.css, which reserves --fd-banner-height) all target the literal role="region" attribute, not a computed role; a <section aria-label> would compute the same role but silently match none of the three.
    <div
      role="region"
      aria-label="Beta documentation notice"
      // Fixed h-10: @coder/docs-theme reserves --fd-banner-height = 2.5rem for
      // this row while it is rendered, and the DocsShell slot that holds it is
      // the sticky element, so the reservation stays true while scrolling.
      className="flex h-10 items-center justify-center gap-3 overflow-hidden whitespace-nowrap border-b border-fd-border bg-fd-accent px-4 py-2 text-sm text-fd-accent-foreground"
    >
      {/*
        Hidden below `sm` rather than left to `truncate`: at a 375px viewport
        the message got 11px of the 287px it needs, so every reader on a phone
        saw an ellipsis and nothing else. The link text carries the meaning on
        its own, and the row's height has to stay a fixed 2.5rem because
        @coder/docs-theme reserves exactly that much for it, so wrapping the
        message onto a second line is not available here.

        `aria-hidden` because the link's accessible name repeats this sentence
        word for word: without it a screen reader announces the lead, then the
        link that starts by announcing the lead again.
      */}
      <span aria-hidden="true" className="hidden truncate sm:inline">
        {message}
      </span>
      {/*
        The link names the page, so it can be long, and unlike the message it
        is never hidden — it is what the banner is for. `truncate` is what
        keeps a long title from pushing the close button past the right edge
        of a 375px viewport: its `overflow: hidden` also zeroes the flex
        item's automatic minimum size, so the item ellipsizes instead of
        holding its content width. `min-w-0` states that intent outright and
        keeps it true if the truncation ever moves to an inner element.
      */}
      <a
        href={href}
        rel="noopener"
        aria-label={betaBannerLinkLabel(message, version, title)}
        className="min-w-0 truncate font-medium underline underline-offset-4"
      >
        {betaBannerLinkText(version, title)}
      </a>
      <button
        type="button"
        aria-label="Dismiss the beta documentation notice"
        className="ml-2 shrink-0 rounded px-2 py-1 hover:bg-fd-accent-foreground/10 focus-visible:outline focus-visible:outline-2"
        onClick={() => {
          writeDismissed(store, key);
          setDismissedKey(key);
        }}
      >
        ×
      </button>
    </div>
  );
}
