// Fumadocs' code highlighter tests a fence language with `lang in bundledLanguages`,
// which is true for inherited keys such as `constructor`, so Shiki then throws
// and fails the whole build. Any language that is not a plain grammar name, or
// that names an inherited key, becomes `text` before the highlighter sees it.

import type { HastNode } from "./rehype-sanitize-coder-docs.js";

const LANGUAGE_PREFIX = "language-";
const SAFE_LANGUAGE = /^[a-z0-9+#.-]+$/;
export const FALLBACK_LANGUAGE = "text";

function isSafeLanguage(lang: string): boolean {
  return SAFE_LANGUAGE.test(lang) && !(lang in Object.prototype);
}

function visit(node: HastNode): void {
  if (!Array.isArray(node.children)) return;
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tagName === "pre") fixPre(child);
    visit(child);
  }
}

function fixPre(pre: HastNode): void {
  const head = pre.children?.[0];
  if (!head || head.type !== "element" || head.tagName !== "code") return;
  const classes = head.properties?.className;
  if (!Array.isArray(classes)) return;
  const at = classes.findIndex((c) => typeof c === "string" && c.startsWith(LANGUAGE_PREFIX));
  if (at === -1) return;
  const lang = (classes[at] as string).slice(LANGUAGE_PREFIX.length);
  if (isSafeLanguage(lang)) return;
  classes[at] = `${LANGUAGE_PREFIX}${FALLBACK_LANGUAGE}`;
}

export function rehypeSafeCodeLanguage() {
  return (tree: HastNode): void => {
    visit(tree);
  };
}
