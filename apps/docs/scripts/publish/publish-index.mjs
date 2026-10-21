// The publish job treats the export artifact as data. Everything it prints or
// uploads from `_publish.json` goes through here first, because GitHub Actions
// reads `::command::` lines out of any step's output.
import { readFile } from "node:fs/promises";
import { hasUnsafePathSegment } from "@coder/docs-manifest";

// `$` is in the set because Next names its dynamic-route payloads
// `__next.$oc$slug.txt`.
const SAFE_ARTIFACT_PATH = /^[A-Za-z0-9._/@$-]+$/;
const MAX_ARTIFACT_PATH_LENGTH = 1024;
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Quote artifact-derived text for a log line: printable ASCII only and
 * truncated, so it can neither end the line it sits in nor start a new one.
 *
 * @param {unknown} value
 * @param {number} [max]
 */
export function describeForLog(value, max = 80) {
  const text = String(value).replace(/[^\x20-\x7e]/g, "?");
  return JSON.stringify(text.length > max ? `${text.slice(0, max)}...` : text);
}

/**
 * Whether an archive key from the artifact may be uploaded and printed: the
 * router's traversal rule plus an allowlist with no control characters.
 *
 * @param {unknown} key
 */
export function isSafeArtifactPath(key) {
  return (
    typeof key === "string" &&
    key.length > 0 &&
    key.length <= MAX_ARTIFACT_PATH_LENGTH &&
    SAFE_ARTIFACT_PATH.test(key) &&
    !key.startsWith("/") &&
    !key.endsWith("/") &&
    !key.includes("//") &&
    !hasUnsafePathSegment(key)
  );
}

/**
 * Parse `_publish.json` and refuse it unless every entry is safe. Errors name
 * the entry by position and never quote the artifact's text.
 *
 * @param {string} text
 * @returns {{ version: 1; files: { path: string; sha256: string }[] }}
 */
export function parsePublishIndex(text) {
  let index;
  try {
    index = JSON.parse(text);
  } catch {
    throw new Error("_publish.json is not valid JSON");
  }
  if (index?.version !== 1 || !Array.isArray(index.files)) {
    throw new Error("_publish.json has an unrecognised shape");
  }
  index.files.forEach((file, i) => {
    if (typeof file !== "object" || file === null) {
      throw new Error(`_publish.json entry ${i} is not an object`);
    }
    if (!isSafeArtifactPath(file.path)) {
      throw new Error(`_publish.json entry ${i} has an unsafe path: ${describeForLog(file.path)}`);
    }
    if (typeof file.sha256 !== "string" || !SHA256.test(file.sha256)) {
      throw new Error(`_publish.json entry ${i} has no valid sha256`);
    }
  });
  return index;
}

/** @param {string} file */
export async function readPublishIndex(file) {
  return parsePublishIndex(await readFile(file, "utf8"));
}
