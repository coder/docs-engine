import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";
import {
  ExperimentalNote,
  FEATURE_STAGES_HREF,
  PremiumCallout,
  PremiumNote,
} from "./annotations.js";

test("PremiumNote renders the label, the callout, and the body", () => {
  const html = renderToString(
    <PremiumNote>
      <PremiumCallout>
        <p>Needs a license.</p>
      </PremiumCallout>
      <p>Body.</p>
    </PremiumNote>,
  );
  assert.match(html, /data-annotation="premium"/);
  assert.match(html, /Premium</);
  assert.match(html, /Needs a license\./);
  assert.match(html, /Body\./);
});

test("ExperimentalNote names the flag and links to the feature-stages page", () => {
  const html = renderToString(
    <ExperimentalNote flag="mcp-server-http" displayName="MCP HTTP Server">
      <p>Body.</p>
    </ExperimentalNote>,
  );
  assert.match(html, /data-annotation="experimental"/);
  assert.match(html, /Experimental: MCP HTTP Server/);
  assert.match(html, /<code[^>]*>mcp-server-http<\/code>/);
  // The default, for direct React use: a surface served at the site root.
  assert.match(html, new RegExp(`href="${FEATURE_STAGES_HREF}"`));
});

test("ExperimentalNote takes its feature-stages href from the prop the compiler sets", () => {
  // The compile step passes the version being read (`/@0.1/…`), so an archived
  // version's block must not link into the mainline docs.
  const html = renderToString(
    <ExperimentalNote
      flag="mcp-server-http"
      displayName="MCP HTTP Server"
      href="/@0.1/install/releases/feature-stages"
    >
      <p>Body.</p>
    </ExperimentalNote>,
  );
  assert.match(html, /href="\/@0\.1\/install\/releases\/feature-stages"/);
  assert.doesNotMatch(html, /href="\/install\/releases\/feature-stages"/);
});
