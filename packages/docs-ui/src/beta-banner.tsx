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
const DEFAULT_MESSAGE = "You are reading the beta documentation.";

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
 * A `legacyBase` this component may safely turn into a link: an absolute
 * `https:` URL, no query or fragment, no trailing slash, a non-empty host,
 * and no leading/trailing whitespace or control characters (which `new URL`
 * would otherwise trim away silently, masking what the raw value actually
 * said). The manifest schema already enforces this shape at write time
 * (`packages/docs-manifest/src/items.ts`), but that is a property of one
 * producer, not of the value this component receives over the wire — mirrors
 * `mdx.tsx`'s stance that every href docs-ui renders is checked where it is
 * used, not trusted from its source.
 */
export function isSafeLegacyBase(base: string): boolean {
  if (base !== base.trim() || base.endsWith("/")) return false;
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

/** Enabled banner with a safe link base, and a release line or tag: never `main`, never a development line. */
export function shouldShowBetaBanner(
  banner: VersionsDocumentBanner | null | undefined,
  version: BetaBannerVersion | null,
): boolean {
  if (!banner?.enabled || version === null) return false;
  if (!isSafeLegacyBase(banner.legacyBase)) return false;
  return version.id !== "main" && version.channel !== "development";
}

/** The dismissal key includes the message so a changed message reappears once. */
export function betaBannerStorageKey(message: string | null): string {
  return `${STORAGE_PREFIX}${message ?? ""}`;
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
  slug,
  fetchImpl,
  storage,
}: {
  versionsUrl: string;
  version: BetaBannerVersion | null;
  slug: string[];
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  /**
   * Test seam; production uses window.localStorage, tolerating its absence.
   * Must be a stable reference across renders — an inline object literal
   * changes identity every render, which recomputes `store` below and can
   * overwrite a click-set dismissal with a fresh (stale) storage read.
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
  return (
    // biome-ignore lint/a11y/useSemanticElements: the test suite and this component's accessibility contract both target the literal role="region" attribute (queried via `[role="region"]`), not a computed role; a <section aria-label> would compute the same role but the literal attribute is what is asserted and looked up.
    <div
      role="region"
      aria-label="Beta documentation notice"
      className="flex h-10 items-center justify-center gap-3 overflow-hidden whitespace-nowrap border-b border-fd-border bg-fd-accent px-4 py-2 text-sm text-fd-accent-foreground"
    >
      <span className="truncate">{banner.message ?? DEFAULT_MESSAGE}</span>
      <a href={href} rel="noopener" className="font-medium underline underline-offset-4">
        Switch to the current documentation
      </a>
      <button
        type="button"
        aria-label="Dismiss the beta documentation notice"
        className="ml-2 rounded px-2 py-1 hover:bg-fd-accent-foreground/10 focus-visible:outline focus-visible:outline-2"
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
