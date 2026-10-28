import { JSDOM } from "jsdom";

/** @param {string} html */
export const documentOf = (html) => new JSDOM(html).window.document;

/**
 * @param {Element | null | undefined} el
 * @param {string} href - compared with any trailing slash dropped
 */
export const sameHref = (el, href) => el?.getAttribute("href")?.replace(/\/$/, "") === href;

/**
 * @param {Document} doc
 * @param {string} href
 */
export const linksTo = (doc, href) =>
  [...doc.querySelectorAll("[href]")].some((el) => sameHref(el, href));

/**
 * Every `src` and `href` value in the page.
 * @param {Document} doc
 */
export const urlAttributes = (doc) =>
  [...doc.querySelectorAll("[src], [href]")].flatMap((el) =>
    ["src", "href"].flatMap((name) => el.getAttribute(name) ?? []),
  );

/**
 * The inline scripts' text with the RSC flight data's escaped quotes undone.
 * @param {Document} doc
 */
export const flightText = (doc) =>
  [...doc.querySelectorAll("script:not([src])")]
    .map((script) => script.textContent ?? "")
    .join("\n")
    .replaceAll('\\"', '"');

/**
 * The page-shell elements a markup fragment carries, such as a Markdown twin
 * that should hold none.
 * @param {string} markup
 */
export const pageShellTags = (markup) => {
  const doc = documentOf(markup);
  const tags = [
    ...doc.querySelectorAll("head > *, meta, title, link, base, style, script, nav, aside"),
  ].map((el) => el.localName);
  if (doc.documentElement.attributes.length > 0) tags.push("html");
  if (doc.body.attributes.length > 0) tags.push("body");
  return tags;
};
