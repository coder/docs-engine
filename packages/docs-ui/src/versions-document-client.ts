"use client";

import { isObject } from "@coder/docs-config/client";
import { useEffect, useRef, useState } from "react";

/**
 * The parts of the router's /versions.json this package reads. The document
 * is schemaVersion 1 and additive, so unknown fields are carried untyped; a
 * document that fails this structural check is treated as absent, never as
 * an error to surface, because every consumer here fails hidden.
 */
export interface VersionsDocumentBanner {
  enabled: boolean;
  legacyBase: string;
  betaBase: string;
  message: string | null;
}

export interface VersionsDocumentFeedback {
  enabled: boolean;
  muted: string[];
  message: string | null;
}

export interface VersionsDocumentShape {
  schemaVersion: 1;
  banner: VersionsDocumentBanner | null;
  feedback: VersionsDocumentFeedback | null;
  lines: unknown[];
  /** Every other field the document carries (`development`, `tags`, ...), for consumers to validate themselves. */
  [extra: string]: unknown;
}

export type VersionsDocumentState =
  | { status: "loading"; document: null }
  | { status: "ready"; document: VersionsDocumentShape }
  | { status: "error"; document: null };

function isBanner(value: unknown): value is VersionsDocumentBanner {
  if (!isObject(value)) return false;
  return (
    typeof value.enabled === "boolean" &&
    typeof value.legacyBase === "string" &&
    typeof value.betaBase === "string" &&
    (value.message === null || typeof value.message === "string")
  );
}

function isFeedback(value: unknown): value is VersionsDocumentFeedback {
  if (!isObject(value)) return false;
  return (
    typeof value.enabled === "boolean" &&
    Array.isArray(value.muted) &&
    value.muted.every((entry) => typeof entry === "string") &&
    (value.message === null || typeof value.message === "string")
  );
}

function asDocument(value: unknown): VersionsDocumentShape | null {
  if (!isObject(value) || value.schemaVersion !== 1 || !Array.isArray(value.lines)) return null;
  const banner = value.banner === undefined || value.banner === null ? null : value.banner;
  if (banner !== null && !isBanner(banner)) return null;
  return {
    ...(value as Record<string, unknown>),
    schemaVersion: 1,
    lines: value.lines,
    banner,
    feedback: isFeedback(value.feedback) ? value.feedback : null,
  } as VersionsDocumentShape;
}

/**
 * Fetch and validate the document. Never throws: a non-200, a network error,
 * a malformed body, or the timeout all resolve to null.
 */
export async function fetchVersionsDocument(
  url: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<VersionsDocumentShape | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    return asDocument(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// One in-flight or settled request per url for the life of the page, so the
// banner and the picker share a fetch instead of racing two. Keyed by url
// only: the first caller's fetchImpl is the one used for that url for the
// page's life, so tests must call resetVersionsDocumentCache() between cases.
const cache = new Map<string, Promise<VersionsDocumentShape | null>>();

/** Test seam: forget cached documents between cases. */
export function resetVersionsDocumentCache(): void {
  cache.clear();
}

function load(url: string, fetchImpl?: typeof fetch): Promise<VersionsDocumentShape | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = fetchVersionsDocument(url, { fetchImpl });
    cache.set(url, pending);
  }
  return pending;
}

/** Subscribe a component to the document at `url`; see `VersionsDocumentState`. */
export function useVersionsDocument(
  url: string,
  options: { fetchImpl?: typeof fetch } = {},
): VersionsDocumentState {
  const [state, setState] = useState<VersionsDocumentState>({ status: "loading", document: null });
  // A ref, not a dependency: an inline fetchImpl has a new identity every
  // render, and depending on it would re-run the effect forever once paired
  // with the state bail-out below settles on an unchanging reference.
  const fetchImplRef = useRef(options.fetchImpl);
  fetchImplRef.current = options.fetchImpl;
  useEffect(() => {
    let cancelled = false;
    load(url, fetchImplRef.current).then((document) => {
      if (cancelled) return;
      const next: VersionsDocumentState = document
        ? { status: "ready", document }
        : { status: "error", document: null };
      // Bail out of the object always being fresh so a consumer whose
      // fetchImpl identity changes every render does not loop forever.
      setState((prev) =>
        prev.status === next.status && prev.document === next.document ? prev : next,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [url]);
  return state;
}
