import { TWIN } from "./markdown-twins";

const PLAIN_SEGMENT = /^[A-Za-z0-9._-]+$/;
const VERSION_DOT = /\d\.\d/;

function slug(segment: string): string {
  return segment.replace(/[^A-Za-z0-9_]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * The engine's path for a page path the classic site spells with a version
 * number's dots (`esr-2.24-2.29-upgrade`), which the sync's slugs collapse to
 * dashes (`esr-2-24-2-29-upgrade`); a Markdown twin keeps its `.md`. Only a
 * plain segment with a digit-dot-digit changes, so a missed file such as
 * `logo.png` is never retried. Null when nothing changes.
 */
export function dottedSlugPath(rest: string): string | null {
  const segments = rest.split("/");
  const last = segments.length - 1;
  const slugged = segments.map((segment, index) => {
    if (!PLAIN_SEGMENT.test(segment) || !VERSION_DOT.test(segment)) return segment;
    const twin = index === last && segment.endsWith(TWIN) ? TWIN : "";
    const stem = slug(segment.slice(0, segment.length - twin.length));
    return stem === "" ? segment : `${stem}${twin}`;
  });
  const path = slugged.join("/");
  return path === rest ? null : path;
}
