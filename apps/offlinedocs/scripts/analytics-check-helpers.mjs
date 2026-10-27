// Pure helpers for scripts/analytics-check.mjs.
import { GTM_CONTAINER_ID, GTM_SCRIPT_URL, OSANO_SCRIPT_URL } from "@coder/docs-config";

/** What the public site's analytics leave in a page: the scripts' hosts, the container, the bootstrap, the footer control. */
export const ANALYTICS_MARKERS = [
  new URL(OSANO_SCRIPT_URL).host,
  new URL(GTM_SCRIPT_URL).host,
  GTM_CONTAINER_ID,
  'id="consent-mode"',
  "data-cookie-preferences",
];

/**
 * Every analytics marker in a page's text. A plain substring scan over the
 * whole file, so a marker counts wherever it appears, script or not.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function findAnalyticsMarkers(text) {
  return ANALYTICS_MARKERS.filter((marker) => text.includes(marker));
}
