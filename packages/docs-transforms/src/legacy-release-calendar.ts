// The Releases page on older coder/coder refs carries a static table between
// two HTML comments. The sync strips comments before the compile ever sees
// the page, so the region is rewritten into the `data-releases-table` marker
// here, first, keeping the page's line count so defect reports still name the
// line the author edits.

export const LEGACY_CALENDAR_START = "<!-- RELEASE_CALENDAR_START -->";
export const LEGACY_CALENDAR_END = "<!-- RELEASE_CALENDAR_END -->";

/** What the marker holds when there is no schedule to render in its place. */
export const RELEASES_TABLE_FALLBACK =
  "Refer to [GitHub releases](https://github.com/coder/coder/releases) for the latest patch of each release.";

/**
 * Replace the legacy calendar region with a `<div data-releases-table>`
 * marker holding the fallback link, line for line. The region needs at least
 * five lines (the two comments, a header, a separator, and one row) to hold
 * the marker; a shorter or unterminated region is left as it is.
 */
export function rewriteLegacyReleaseCalendar(content: string): string {
  const lines = content.split("\n");
  const start = lines.findIndex((line) => line.trim() === LEGACY_CALENDAR_START);
  if (start === -1) return content;
  const end = lines.findIndex((line, i) => i > start && line.trim() === LEGACY_CALENDAR_END);
  if (end === -1 || end - start < 4) return content;
  const marker = ["<div data-releases-table>", "", RELEASES_TABLE_FALLBACK, ""];
  for (let i = start; i < end; i++) lines[i] = marker[i - start] ?? "";
  lines[end] = "</div>";
  return lines.join("\n");
}
