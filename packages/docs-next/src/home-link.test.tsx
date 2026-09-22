import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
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
  const out = renderToStaticMarkup(<HomeLink href="https://coder.com/" className="text-xs" />);
  assert.match(
    out,
    /^<a href="https:\/\/coder\.com\/" rel="noreferrer noopener" data-home-link=""/,
  );
  assert.doesNotMatch(out, /target=/);
  assert.match(out, /class="[^"]*text-xs[^"]*"/);
  assert.match(out, />coder\.com<span class="sr-only"> \(opens the main site\)<\/span><svg/);
  assert.match(out, /<svg[^>]*aria-hidden="true"/);
});
