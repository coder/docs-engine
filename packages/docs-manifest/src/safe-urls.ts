// Imports no zod, so client code (the beta banner) can use this subpath.
import { isUnsafePathSegment } from "./path-safety.js";

/** Whether `value` is a URL whose authority is spelled exactly `https://<host>/`: no userinfo, port or case change. */
export function isPlainHost(value: string, host: string): boolean {
  return URL.canParse(value) && value.startsWith(`https://${host}/`);
}

export const BANNER_HOST = "coder.com";

/**
 * A banner base a page path can be appended to (`${legacyBase}/v2.36/install`):
 * `https://coder.com/<path>` with no surrounding whitespace, trailing slash,
 * empty segment, query or fragment. Read from the raw string, because `new URL`
 * trims whitespace and hides a bare `?` or `#`. The manifest schema and the
 * banner component both judge the served string with this one check.
 */
export function isSafeBannerBase(value: string): boolean {
  if (value !== value.trim() || value.endsWith("/")) return false;
  if (value.includes("?") || value.includes("#")) return false;
  if (value.includes("//", value.indexOf("://") + 3)) return false;
  return isPlainHost(value, BANNER_HOST);
}

const FEEDBACK_PATH_MAX = 512;

/** A page key such as `/v2.36/admin/users/`: a leading slash, bounded length, and no segment that could traverse. */
export function isSafeFeedbackPath(path: string): boolean {
  if (!path.startsWith("/") || path.length > FEEDBACK_PATH_MAX) return false;
  const segments = path.slice(1).split("/");
  if (segments.at(-1) === "") segments.pop();
  return segments.every((segment) => segment !== "" && !isUnsafePathSegment(segment));
}

/** A page path ended with a slash, the form both the widget and the handler compare. */
export function canonicalFeedbackPath(path: string): string {
  return path.endsWith("/") ? path : `${path}/`;
}

/** The opinions a reader can give, in the order the faces show; the widget and the handler share them. */
export const FEEDBACK_OPINIONS = ["hate", "not-great", "okay", "love"] as const;

export type FeedbackOpinion = (typeof FEEDBACK_OPINIONS)[number];

export const FEEDBACK_OPINION_LABELS: Record<FeedbackOpinion, string> = {
  hate: "Hate it",
  "not-great": "Not great",
  okay: "It's okay",
  love: "Love it",
};

/** The longest message, in characters, the widget offers and the handler accepts. */
export const FEEDBACK_MESSAGE_MAX = 2000;
