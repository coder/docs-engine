"use client";

import { X } from "@phosphor-icons/react/ssr";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type VersionsDocumentBanner, useVersionsDocument } from "./versions-document-client.js";

/** What a build knows about the version it is rendering. */
export interface BetaBannerVersion {
  id: string;
  channel?: string;
  root: boolean;
}

const STORAGE_PREFIX = "coder-docs-beta-banner:";

export const BETA_BANNER_HEIGHT_VAR = "--beta-banner-height";
const RESERVED_SPACE = `calc(var(${BETA_BANNER_HEIGHT_VAR}) + 2rem)`;

function reserveSpaceFor(card: HTMLElement): () => void {
  const root = card.ownerDocument.documentElement;
  const body = card.ownerDocument.body;
  const measure = () => {
    root.style.setProperty(BETA_BANNER_HEIGHT_VAR, `${card.getBoundingClientRect().height}px`);
  };
  measure();
  root.style.setProperty("scroll-padding-bottom", RESERVED_SPACE);
  body.style.setProperty("margin-bottom", RESERVED_SPACE);
  const observer = new ResizeObserver(measure);
  observer.observe(card);
  return () => {
    observer.disconnect();
    root.style.removeProperty(BETA_BANNER_HEIGHT_VAR);
    root.style.removeProperty("scroll-padding-bottom");
    body.style.removeProperty("margin-bottom");
  };
}

// Radix and other overlay libraries leave a closed dialog in the DOM (for
// example react-medium-image-zoom's portal for every zoomable image), so this
// matches only an overlay that is actually open: Radix sets data-state="open",
// native <dialog> exposes [open], and the mobile sidebar drawer (#150) is
// neither role="dialog" nor guaranteed to call preventDefault(), so it is
// named here as a second guard.
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], dialog[open], #nd-sidebar-mobile[data-state="open"]';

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

/**
 * Moves focus to stable content before the card unmounts, for a dismissal
 * that started with focus inside it (the notice link, or the dismiss
 * button): without this, focus falls to `<body>` and the next Tab starts
 * over from the top of the document. `#nd-page` is given a temporary
 * `tabindex` when it has none, removed again on blur, so it never becomes a
 * permanent extra stop in the page's tab order.
 */
function focusMainContent(doc: Document): void {
  const main = doc.getElementById("nd-page");
  const target = main instanceof HTMLElement ? main : doc.body;
  const hadTabIndex = target.hasAttribute("tabindex");
  if (!hadTabIndex) target.setAttribute("tabindex", "-1");
  target.focus();
  if (!hadTabIndex) {
    target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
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
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  // `persist` remembers the dismissal across page loads. Only a deliberate
  // dismissal does: the button, or Escape pressed from inside the card. A
  // page-wide Escape still hides the card, but only until the next page load,
  // so an Escape meant for something else can't hide it on every page.
  const dismiss = useCallback(
    ({ persist }: { persist: boolean }) => {
      if (card?.contains(card.ownerDocument.activeElement)) {
        focusMainContent(card.ownerDocument);
      }
      if (persist) writeDismissed(store, key);
      setDismissedKey(key);
    },
    [store, key, card],
  );

  useEffect(() => {
    if (!card) return;
    const release = reserveSpaceFor(card);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (card.ownerDocument.querySelector(OPEN_OVERLAY)) return;
      dismiss({ persist: card.contains(card.ownerDocument.activeElement) });
    };
    card.ownerDocument.addEventListener("keydown", onKeyDown);
    return () => {
      card.ownerDocument.removeEventListener("keydown", onKeyDown);
      release();
    };
  }, [card, dismiss]);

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
    // biome-ignore lint/a11y/useSemanticElements: the test suite and this component's accessibility contract target the literal role="region" attribute, not a computed role; a <section aria-label> would compute the same role but silently match neither.
    <div
      role="region"
      ref={setCard}
      aria-label="Beta documentation notice"
      // Floats over the content at the bottom of the viewport, inside the
      // content column's width, rather than sitting in the flow above the
      // layout. The banner appears only after /versions.json has answered, so
      // anything that takes layout space moves the whole page once per first
      // load and adds its height to a layout that already fills the viewport,
      // which gave short pages a scrollbar. A fixed element takes no space,
      // so its arrival moves nothing; what it reserves is scroll padding and a
      // margin past the end of the page, neither of which moves painted content.
      className="fixed inset-x-4 bottom-4 z-40 mx-auto flex w-fit max-w-2xl flex-wrap items-center gap-x-3 gap-y-1 rounded border border-fd-border bg-fd-accent py-3 pr-12 pl-4 text-sm text-fd-accent-foreground shadow-lg"
    >
      {/*
        The card wraps, so the message stays visible at every width instead of
        being dropped on phones the way a fixed-height row forced.

        `aria-hidden` because the link's accessible name repeats this sentence
        word for word: without it a screen reader announces the lead, then the
        link that starts by announcing the lead again.
      */}
      <span aria-hidden="true">{message}</span>
      {/*
        The link names the page, so it can be long; the card wraps rather than
        clipping it, since the link is what the banner is for.
      */}
      <a
        href={href}
        rel="noopener"
        aria-label={betaBannerLinkLabel(message, version, title)}
        className="min-w-0 break-words font-medium underline underline-offset-4"
      >
        {betaBannerLinkText(version, title)}
      </a>
      <button
        type="button"
        aria-label="Dismiss the beta documentation notice"
        className="absolute top-2 right-2 inline-flex size-7 items-center justify-center rounded hover:bg-fd-accent-foreground/10 focus-visible:outline focus-visible:outline-2"
        onClick={() => dismiss({ persist: true })}
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
