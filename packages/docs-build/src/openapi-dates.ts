import { createHash } from "node:crypto";
import type { ApiDocumentHistory, ApiDocumentRevision } from "@coder/docs-config";

/** How many revisions of the API document `dateApiPages` reads back through by default. */
export const DEFAULT_MAX_API_REVISIONS = 1200;

/** How many revisions `dateApiPages` reads and fingerprints at once. */
const READ_BATCH = 25;

/** JSON with keys sorted at every depth, so equal values serialise the same whatever their key order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** A stable hash of a JSON value, independent of its objects' key order. */
export function fingerprint(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/** Why the walk stopped with pages still undated. */
export type OpenApiDatingStop = "cap" | "boundary" | "unreadable" | "no-history";

export interface OpenApiPageDating {
  /** Each dated page's last change, by file. */
  dates: Map<string, string>;
  /** Pages with a fingerprint at the current document. */
  pages: number;
  /** Revisions whose fingerprints were computed. */
  revisionsRead: number;
  /** Pages changed since the newest commit, which no commit dates yet. */
  uncommitted: number;
  /** Set when pages are left undated because the walk could not go further back. */
  stoppedAt?: OpenApiDatingStop;
  /** The failure that made the walk stop, when it stopped on one. */
  error?: string;
}

export interface DateApiPagesOptions {
  /** Defaults to `DEFAULT_MAX_API_REVISIONS`. */
  maxRevisions?: number;
}

/**
 * Dates each page from the newest commit after which its fingerprint matches
 * the current one: walks `history` newest first and stops once every page is
 * dated. A page unchanged back to the cap, a shallow boundary, or a revision
 * that cannot be read or fingerprinted stays undated, as does one whose
 * current fingerprint no commit has yet.
 */
export async function dateApiPages(
  current: ReadonlyMap<string, string>,
  history: ApiDocumentHistory,
  fingerprintsOf: (
    text: string,
    pending: ReadonlySet<string>,
  ) => Promise<ReadonlyMap<string, string>>,
  options: DateApiPagesOptions = {},
): Promise<OpenApiPageDating> {
  const maxRevisions = options.maxRevisions ?? DEFAULT_MAX_API_REVISIONS;
  const dates = new Map<string, string>();
  const pending = new Set(current.keys());
  const byBlob = new Map<string, ReadonlyMap<string, string>>();
  const failed = new Map<string, unknown>();
  const revisions = history.revisions.slice(0, maxRevisions);
  let revisionsRead = 0;
  let uncommitted = 0;
  let newer: ApiDocumentRevision | undefined;
  const result = (fields: Partial<OpenApiPageDating>): OpenApiPageDating => ({
    dates,
    pages: current.size,
    revisionsRead,
    uncommitted,
    ...fields,
  });
  const unreadable = (revision: ApiDocumentRevision, error: unknown) =>
    result({
      stoppedAt: "unreadable",
      error: `${revision.commit.slice(0, 12)}: ${error instanceof Error ? error.message : String(error)}`,
    });

  for (let start = 0; start < revisions.length && pending.size > 0; start += READ_BATCH) {
    const batch = revisions.slice(start, start + READ_BATCH);
    const blobs = [
      ...new Set(batch.flatMap((revision) => (revision.blob === undefined ? [] : [revision.blob]))),
    ].filter((blob) => !byBlob.has(blob));
    let texts: string[];
    try {
      texts = await history.read(blobs);
    } catch (error) {
      return unreadable(batch[0] as ApiDocumentRevision, error);
    }
    // Every revision in the batch is fingerprinted at once, for the pages pending when it starts.
    const wanted = new Set(pending);
    const settled = await Promise.allSettled(
      blobs.map((_, index) => fingerprintsOf(texts[index] ?? "", wanted)),
    );
    for (const [index, outcome] of settled.entries()) {
      const blob = blobs[index] as string;
      if (outcome.status === "fulfilled") byBlob.set(blob, outcome.value);
      else failed.set(blob, outcome.reason);
    }
    for (const revision of batch) {
      if (pending.size === 0) break;
      let prints: ReadonlyMap<string, string> = new Map();
      if (revision.blob !== undefined) {
        const known = byBlob.get(revision.blob);
        if (!known) return unreadable(revision, failed.get(revision.blob));
        prints = known;
      }
      revisionsRead++;
      for (const file of pending) {
        if (prints.get(file) === current.get(file)) continue;
        pending.delete(file);
        if (newer) dates.set(file, newer.date);
        else uncommitted++;
      }
      newer = revision;
    }
  }

  if (pending.size === 0) return result({});
  if (history.revisions.length === 0) return result({ stoppedAt: "no-history" });
  if (history.revisions.length > maxRevisions) return result({ stoppedAt: "cap" });
  if (!history.complete) return result({ stoppedAt: "boundary" });
  // The oldest revision added the document, so it created every page still pending.
  for (const file of pending) if (newer) dates.set(file, newer.date);
  return result({});
}
