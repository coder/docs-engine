import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CODER_SOCIAL_LINKS } from "./social-links.js";

test("every profile is an https link with a name", () => {
  assert.deepEqual(
    CODER_SOCIAL_LINKS.map((link) => link.name),
    ["GitHub", "X", "LinkedIn", "Discord", "YouTube"],
  );
  for (const link of CODER_SOCIAL_LINKS) assert.equal(new URL(link.href).protocol, "https:");
});

test("every icon is an inline, decorative SVG that follows the text color", () => {
  for (const link of CODER_SOCIAL_LINKS) {
    const html = renderToStaticMarkup(link.icon);
    assert.match(html, /^<svg[^>]*fill="currentColor"/, link.name);
    assert.match(html, /aria-hidden="true"/, link.name);
    assert.doesNotMatch(html, /<img|<image|<use|href=|style=/, link.name);
  }
});
