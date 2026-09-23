import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StateBadges } from "./state-badges.js";

test("the sidebar pills are plain spans, one per state, never a link", () => {
  const html = renderToStaticMarkup(<StateBadges states={["premium", "early access"]} />);
  assert.equal(
    html,
    '<span class="docs-state-pill" data-state="premium" data-tone="purple" data-variant="sidebar" aria-label="Premium">Premium</span>' +
      '<span class="docs-state-pill" data-state="early access" data-tone="orange" data-variant="sidebar" aria-label="Early Access">Early Access</span>',
  );
});

test("nothing renders for no states, and an unknown value is skipped", () => {
  assert.equal(renderToStaticMarkup(<StateBadges states={[]} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={undefined} />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={["gold"]} />), "");
  const mixed = renderToStaticMarkup(<StateBadges states={["gold", "beta"]} />);
  assert.match(mixed, /data-state="beta"/);
  assert.doesNotMatch(mixed, /gold/);
});

test("the alias spelling renders the same pill as the manifest spelling", () => {
  const html = renderToStaticMarkup(<StateBadges states={["early_access"]} />);
  assert.match(html, /data-state="early_access" data-tone="orange"[^>]*>Early Access</);
});

// The loader plugin puts this module in the apps' route handlers' server
// graph, which should hold no client-boundary module (Next's or fumadocs'
// `Link`).
test("the sidebar module imports no client-boundary module", () => {
  const source = readFileSync(new URL("./state-badges.tsx", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["@coder/docs-config", "react"]);
});
