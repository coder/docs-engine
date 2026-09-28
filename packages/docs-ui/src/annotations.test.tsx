import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../test/dom.js";
import {
  ExperimentalNote,
  FEATURE_STAGES_HREF,
  PremiumCallout,
  PremiumNote,
} from "./annotations.js";

test("PremiumNote renders the label, the callout, and the body", () => {
  const root = renderToFragment(
    <PremiumNote>
      <PremiumCallout>
        <p>Needs a license.</p>
      </PremiumCallout>
      <p>Body.</p>
    </PremiumNote>,
  );
  assert.ok(root.querySelector('[data-annotation="premium"]'));
  assert.ok(root.textContent?.includes("Premium"));
  assert.ok(root.textContent?.includes("Needs a license."));
  assert.ok(root.textContent?.includes("Body."));
});

test("ExperimentalNote names the flag and links to the feature-stages page", () => {
  const root = renderToFragment(
    <ExperimentalNote flag="mcp-server-http" displayName="MCP HTTP Server">
      <p>Body.</p>
    </ExperimentalNote>,
  );
  assert.ok(root.querySelector('[data-annotation="experimental"]'));
  assert.ok(root.textContent?.includes("Experimental: MCP HTTP Server"));
  assert.equal(root.querySelector("code")?.textContent, "mcp-server-http");
  // The default, for direct React use: a surface served at the site root.
  assert.equal(root.querySelector("a")?.getAttribute("href"), FEATURE_STAGES_HREF);
});

test("ExperimentalNote takes its feature-stages href from the prop the compiler sets", () => {
  // The compile step passes the version being read (`/@0.1/…`), so an archived
  // version's block must not link into the mainline docs.
  const root = renderToFragment(
    <ExperimentalNote
      flag="mcp-server-http"
      displayName="MCP HTTP Server"
      href="/@0.1/install/releases/feature-stages"
    >
      <p>Body.</p>
    </ExperimentalNote>,
  );
  const href = root.querySelector("a")?.getAttribute("href");
  assert.equal(href, "/@0.1/install/releases/feature-stages");
  assert.equal(root.querySelector('a[href="/install/releases/feature-stages"]'), null);
});
