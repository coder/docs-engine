import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";
import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";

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
  assert.match(html, /href="\/install\/releases\/feature-stages"/);
});
