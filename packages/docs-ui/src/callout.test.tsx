import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";
import { ExperimentalNote, PremiumCallout } from "./annotations.js";
import { Callout } from "./callout.js";

test("Callout carries the class the brand styles hang on, keeping the Fumadocs type color", () => {
  const html = renderToString(
    <Callout type="error" title="Caution">
      <p>Body.</p>
    </Callout>,
  );
  assert.match(html, /class="[^"]*\bdocs-callout\b/);
  assert.match(html, /--callout-color:var\(--color-fd-error\b/);
  assert.match(html, /Caution/);
});

test("Callout keeps a caller's own class alongside the brand class", () => {
  const html = renderToString(<Callout className="extra">Body.</Callout>);
  assert.match(html, /class="[^"]* docs-callout extra"/);
});

test("the annotation callouts use the branded Callout", () => {
  assert.match(
    renderToString(<PremiumCallout>Body.</PremiumCallout>),
    /class="[^"]*\bdocs-callout\b/,
  );
  assert.match(
    renderToString(<ExperimentalNote flag="f" displayName="F" />),
    /class="[^"]*\bdocs-callout\b/,
  );
});
