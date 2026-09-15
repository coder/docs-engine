"use client";

import { useEffect, useState } from "react";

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

export interface VersionsDocumentShape {
  schemaVersion: 1;
  banner: VersionsDocumentBanner | null;
  lines: unknown[];
}

export type VersionsDocumentState =
  | { status: "loading"; document: null }
  | { status: "ready"; document: VersionsDocumentShape }
  | { status: "error"; document: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBanner(value: unknown): value is VersionsDocumentBanner {
  if (!isRecord(value)) return false;
  return (
    typeof value.enabled === "boolean" &&
    typeof value.legacyBase === "string" &&
    typeof value.betaBase === "string" &&
    (value.message === null || typeof value.message === "string")
  );
}

function asDocument(value: unknown): VersionsDocumentShape | null {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.lines)) return null;
  const banner = value.banner === undefined || value.banner === null ? null : value.banner;
  if (banner !== null && !isBanner(banner)) return null;
  return {
    ...(value as Record<string, unknown>),
    schemaVersion: 1,
    lines: value.lines,
    banner,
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
// banner and the picker share a fetch instead of racing two.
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
  const { fetchImpl } = options;
  useEffect(() => {
    let cancelled = false;
    load(url, fetchImpl).then((document) => {
      if (cancelled) return;
      setState(document ? { status: "ready", document } : { status: "error", document: null });
    });
    return () => {
      cancelled = true;
    };
  }, [url, fetchImpl]);
  return state;
}
