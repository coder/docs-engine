import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentProps } from "react";
import { renderToFragment } from "../test/dom.js";
import { withPlainAbsoluteLinks } from "./docs-link.js";

function AppLink({ href, children, ...props }: ComponentProps<"a">) {
  return (
    <a {...props} href={href} data-app-link="">
      {children}
    </a>
  );
}
const DocsLink = withPlainAbsoluteLinks(AppLink);

test("a full URL is a plain anchor, so the docs app never prefetches or routes it", () => {
  for (const href of ["https://coder.com/", "https://coder.com/pricing", "//coder.com/"]) {
    const link = renderToFragment(
      <DocsLink href={href} aria-label="Coder home" className="mark">
        home
      </DocsLink>,
    ).querySelector("a");
    assert.equal(link?.hasAttribute("data-app-link"), false, href);
    assert.equal(link?.getAttribute("href"), href);
    assert.equal(link?.getAttribute("aria-label"), "Coder home");
    assert.equal(link?.getAttribute("class"), "mark");
    assert.equal(link?.textContent, "home");
  }
});

test("a path in the docs keeps the app's link", () => {
  for (const href of ["/", "/install", "#top"]) {
    const link = renderToFragment(<DocsLink href={href}>page</DocsLink>).querySelector("a");
    assert.equal(link?.hasAttribute("data-app-link"), true, href);
    assert.equal(link?.getAttribute("href"), href);
  }
});
