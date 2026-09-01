import assert from "node:assert/strict";
import test from "node:test";
import { Gate } from "@coder/docs-ui";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsProvider } from "./provider.js";

// Server-render the provider (a static export prerenders exactly this way) and
// assert the gating contract: content appears only when a static context grants
// it, and the default is fail-closed.

test("DocsProvider with a static premium context opens matching gates", () => {
  const out = renderToStaticMarkup(
    <DocsProvider context={{ license: "premium", features: {}, vars: {} }}>
      <Gate cond="premium">secret</Gate>
    </DocsProvider>,
  );
  assert.match(out, /secret/);
});

test("DocsProvider defaults to the fail-closed context", () => {
  const out = renderToStaticMarkup(
    <DocsProvider>
      <Gate cond="premium">secret</Gate>
      <Gate cond="oss">visible on oss</Gate>
    </DocsProvider>,
  );
  assert.doesNotMatch(out, /secret/);
  assert.match(out, /visible on oss/);
});

test("DocsProvider with a fetcher renders gated content hidden in static output", () => {
  // The fetch resolves only in the browser; the prerendered HTML must carry the
  // closed state.
  const out = renderToStaticMarkup(
    <DocsProvider context={{ fetch: () => Promise.reject(new Error("not in SSR")) }}>
      <Gate cond="premium">secret</Gate>
    </DocsProvider>,
  );
  assert.doesNotMatch(out, /secret/);
});
