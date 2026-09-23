import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StateBadges, stateBadgeHref } from "./state-badges.js";

test("the sidebar variant renders one plain pill per state, never a link", () => {
  const html = renderToStaticMarkup(
    <StateBadges states={["premium", "early access"]} variant="sidebar" />,
  );
  assert.equal(
    html,
    '<span class="docs-state-pill" data-state="premium" data-tone="purple" data-variant="sidebar" aria-label="Premium">Premium</span>' +
      '<span class="docs-state-pill" data-state="early access" data-tone="orange" data-variant="sidebar" aria-label="Early Access">Early Access</span>',
  );
});

test("the title variant links each pill to the page that explains it, inside the version", () => {
  const html = renderToStaticMarkup(
    <StateBadges states={["premium", "beta"]} variant="title" versionBase="/@2.36" />,
  );
  assert.match(html, /^<div class="docs-state-pills" data-state-pills="title">/);
  const premium = /<a [^>]*>Premium<\/a>/.exec(html)?.[0] ?? "";
  assert.match(premium, /href="\/@2\.36\/admin\/licensing"/);
  assert.match(premium, /class="docs-state-pill"/);
  assert.match(premium, /data-state="premium" data-tone="purple" data-variant="title"/);
  const beta = /<a [^>]*>Beta<\/a>/.exec(html)?.[0] ?? "";
  assert.match(beta, /href="\/@2\.36\/install\/releases\/feature-stages"/);
  assert.match(beta, /data-state="beta" data-tone="sky" data-variant="title"/);
  assert.doesNotMatch(html, /target=|rel=/, "an in-site link opens in the same tab");
});

test("the mainline has no version prefix, whether given as an empty string or a bare slash", () => {
  for (const versionBase of [undefined, "", "/"]) {
    const html = renderToStaticMarkup(
      <StateBadges states={["premium"]} variant="title" versionBase={versionBase} />,
    );
    assert.match(html, /href="\/admin\/licensing"/, JSON.stringify(versionBase));
  }
});

test("a state without a link target, or whose target the version lacks, is a span under the title", () => {
  const deprecated = renderToStaticMarkup(<StateBadges states={["deprecated"]} variant="title" />);
  assert.match(
    deprecated,
    /<span class="docs-state-pill" data-state="deprecated" data-tone="red" data-variant="title">Deprecated<\/span>/,
  );
  assert.doesNotMatch(deprecated, /<a /);
  const missing = renderToStaticMarkup(
    <StateBadges states={["premium"]} variant="title" hasRoute={() => false} />,
  );
  assert.match(missing, /<span class="docs-state-pill" data-state="premium"/);
  assert.doesNotMatch(missing, /<a /);
  const present = renderToStaticMarkup(
    <StateBadges
      states={["premium", "beta"]}
      variant="title"
      hasRoute={(route) => route === "admin/licensing"}
    />,
  );
  assert.match(present, /<a href="\/admin\/licensing"[^>]*data-state="premium"/);
  assert.match(present, /<span [^>]*data-state="beta"/);
});

test("nothing renders for no states, and an unknown value is skipped", () => {
  assert.equal(renderToStaticMarkup(<StateBadges states={[]} variant="title" />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={undefined} variant="sidebar" />), "");
  assert.equal(renderToStaticMarkup(<StateBadges states={["gold"]} variant="title" />), "");
  const mixed = renderToStaticMarkup(<StateBadges states={["gold", "beta"]} variant="sidebar" />);
  assert.match(mixed, /data-state="beta"/);
  assert.doesNotMatch(mixed, /gold/);
});

test("the alias spelling renders the same pill as the manifest spelling", () => {
  const html = renderToStaticMarkup(<StateBadges states={["early_access"]} variant="sidebar" />);
  assert.match(html, /data-state="early_access" data-tone="orange"[^>]*>Early Access</);
});

test("stateBadgeHref joins the version prefix and the target route", () => {
  assert.equal(stateBadgeHref("licensing", "/@2.36"), "/@2.36/admin/licensing");
  assert.equal(stateBadgeHref("feature-stages", ""), "/install/releases/feature-stages");
  assert.equal(stateBadgeHref("feature-stages", "/"), "/install/releases/feature-stages");
});
