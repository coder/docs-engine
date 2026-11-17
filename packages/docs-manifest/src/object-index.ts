// A version's object index: every file the publisher put under an archive
// prefix, with its hash, written by the upload once every object is in place.
// The publisher reads it to reuse unchanged objects; the router reads it to
// refuse a key the version does not have without asking the store.

/** The object each archive prefix carries beside `_publish.json`, keyed by path relative to the prefix. */
export const OBJECT_INDEX_KEY = "_objects.json";

/** Far above a real index (one short entry per file); refuses a runaway one. */
export const MAX_OBJECT_INDEX_BYTES = 16 * 1024 * 1024;

export type ObjectIndexEntry = { sha256?: unknown; bytes?: unknown };

/** The files an object index records; throws when the text is not a version 1 index. */
export function parseObjectIndex(text: string): Record<string, ObjectIndexEntry> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("not valid JSON");
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    parsed.version !== 1 ||
    !("files" in parsed) ||
    typeof parsed.files !== "object" ||
    parsed.files === null ||
    Array.isArray(parsed.files)
  ) {
    throw new Error("unrecognised format");
  }
  return { ...parsed.files };
}
