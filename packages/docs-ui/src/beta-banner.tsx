"use client";

import { useEffect, useMemo, useState } from "react";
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

/** Enabled banner, and a release line or tag: never `main`, never a development line. */
export function shouldShowBetaBanner(
  banner: VersionsDocumentBanner | null | undefined,
  version: BetaBannerVersion | null,
): boolean {
  if (!banner?.enabled || version === null) return false;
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
  /** Test seam; production uses window.localStorage, tolerating its absence. */
  storage?: StorageLike | null;
}) {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  const banner = state.status === "ready" ? state.document.banner : null;
  const key = betaBannerStorageKey(banner?.message ?? null);
  const [dismissed, setDismissed] = useState(false);
  // Recomputed only when the `storage` prop identity changes, not on every
  // render: defaultStorage() would otherwise return a fresh window.localStorage
  // reference each call, re-triggering the effect below.
  const store = useMemo<StorageLike | null>(
    () => (storage === undefined ? defaultStorage() : storage),
    [storage],
  );

  useEffect(() => {
    if (banner) setDismissed(readDismissed(store, key));
  }, [banner, key, store]);

  if (!shouldShowBetaBanner(banner, version) || dismissed || banner === null || version === null)
    return null;

  const href = betaBannerHref(banner.legacyBase, version, slug);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <section> only implies role="region" with an accessible name, and the explicit role documents that contract rather than relying on it implicitly.
    <div
      role="region"
      aria-label="Beta documentation notice"
      className="flex items-center justify-center gap-3 border-b border-fd-border bg-fd-accent px-4 py-2 text-sm text-fd-accent-foreground"
    >
      <span>{banner.message ?? DEFAULT_MESSAGE}</span>
      <a href={href} rel="noopener" className="font-medium underline underline-offset-4">
        Switch to the current documentation
      </a>
      <button
        type="button"
        aria-label="Dismiss the beta documentation notice"
        className="ml-2 rounded px-2 py-1 hover:bg-fd-accent-foreground/10 focus-visible:outline focus-visible:outline-2"
        onClick={() => {
          writeDismissed(store, key);
          setDismissed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
