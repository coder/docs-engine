import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../test/dom.js";
import { HomeLink, homeLinkLabel } from "./home-link.js";

test("homeLinkLabel names the URL's host", () => {
  assert.equal(homeLinkLabel("https://coder.com/"), "coder.com");
  assert.equal(homeLinkLabel("https://www.example.test/docs/"), "www.example.test");
  assert.equal(homeLinkLabel("http://localhost:3000/"), "localhost:3000");
});

test("homeLinkLabel falls back to the value when it is not a URL", () => {
  assert.equal(homeLinkLabel("/"), "/");
  assert.equal(homeLinkLabel("not a url"), "not a url");
});

test("HomeLink is a same-tab anchor with the host as its visible label", () => {
  const out = renderToFragment(<HomeLink href="https://coder.com/" className="text-xs" />);
  assert.equal(out.childElementCount, 1, "renders as a single anchor, with no wrapper");
  const link = out.firstElementChild;
  assert.equal(link?.tagName, "A");
  assert.equal(link.getAttribute("href"), "https://coder.com/");
  assert.equal(link.getAttribute("rel"), "noreferrer noopener");
  assert.equal(link.getAttribute("data-home-link"), "");
  assert.equal(link.getAttribute("target"), null);
  assert.ok(link.classList.contains("text-xs"));
  assert.equal(link.firstChild?.textContent, "coder.com");
  assert.equal(link.querySelector("span.sr-only")?.textContent, " (opens the main site)");
  assert.equal(
    link.lastChild,
    link.querySelector("span.sr-only"),
    "the sr-only span is the last child",
  );
  assert.equal(link.querySelector("svg"), null);
});

test("HomeLink keeps a target at least 24 px tall around its small label", () => {
  const out = renderToStaticMarkup(<HomeLink href="https://coder.com/" className="text-xs" />);
  const anchor = new DOMParser().parseFromString(out, "text/html").querySelector("a");
  for (const c of ["inline-flex", "min-h-6", "items-center"]) {
    assert.ok(anchor?.classList.contains(c), `expected class ${c} in ${anchor?.className}`);
  }
});
