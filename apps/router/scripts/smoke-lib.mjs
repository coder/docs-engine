import { JSDOM } from "jsdom";

/**
 * Whether a response body is the docs site's own not-found page, rendered in
 * the docs shell, rather than the router's plain fallback.
 * @param {string} html
 */
export function isDocsNotFoundPage(html) {
  const doc = new JSDOM(html).window.document;
  return [...doc.querySelectorAll("[data-not-found] h1")].some(
    (h1) => h1.textContent === "Page not found",
  );
}
