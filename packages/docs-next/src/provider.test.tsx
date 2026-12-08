import assert from "node:assert/strict";
import test from "node:test";
import { Experimental, Premium, PremiumCallout } from "@coder/docs-ui";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderToFragment } from "../test/dom.js";
import { DocsLink } from "./docs-link.js";
import { DocsProvider } from "./provider.js";

// A stand-in for the fumadocs RootProvider that records the props it receives
// instead of wiring up real search/theme context, so the embed-seam tests
// below assert on what `DocsProvider` forwards rather than on fumadocs
// internals. Rendered in place of the default provider via `options.provider`.
type RootProviderProps = ComponentProps<typeof RootProvider>;
const captured: { props?: Omit<RootProviderProps, "children"> } = {};
function StubProvider({ children, ...props }: RootProviderProps) {
  captured.props = props;
  return <div data-stub-provider="true">{children}</div>;
}
// `StubProvider` only runs inside the `renderToStaticMarkup` call below,
// indirectly (as fumadocs' `RootProvider` replacement) — TypeScript's control
// flow analysis has no way to see that, so it keeps treating `captured.props`
// as whatever it was set to immediately before that call ("reset to
// `undefined`, then read" narrows straight through to `never`). Reading
// through a function with an explicit return type sidesteps that: the
// function's own flow analysis starts fresh, unaffected by the caller's
// narrowing.
function getCaptured(): Omit<RootProviderProps, "children"> | undefined {
  return captured.props;
}

// Server-render the provider (a static export prerenders exactly this way) and
// assert the context contract: a passed static or fetched context flows
// through to the annotation components, and the default is fail-closed.

test("DocsProvider with a static premium context hides the Premium callout", () => {
  const out = renderToFragment(
    <DocsProvider context={{ license: "premium", features: {}, vars: {} }}>
      <Premium>
        <PremiumCallout>callout</PremiumCallout>
        body
      </Premium>
    </DocsProvider>,
  );
  assert.ok(!out.textContent?.includes("callout"));
  assert.ok(out.textContent?.includes("body"));
});

test("DocsProvider defaults to the fail-closed context", () => {
  const out = renderToFragment(
    <DocsProvider>
      <Premium>
        <PremiumCallout>callout</PremiumCallout>
        body
      </Premium>
      <Experimental flag="x" displayName="X">
        experimentbody
      </Experimental>
    </DocsProvider>,
  );
  assert.ok(out.textContent?.includes("callout"));
  assert.ok(out.textContent?.includes("body"));
  assert.ok(!out.textContent?.includes("experimentbody"));
});

test("DocsProvider with a fetcher renders the Premium callout in static output", () => {
  // The fetch resolves only in the browser; the prerendered HTML must carry the
  // closed (unresolved) state.
  const out = renderToFragment(
    <DocsProvider context={{ fetch: () => Promise.reject(new Error("not in SSR")) }}>
      <Premium>
        <PremiumCallout>callout</PremiumCallout>
        body
      </Premium>
    </DocsProvider>,
  );
  assert.ok(out.textContent?.includes("callout"));
  assert.ok(out.textContent?.includes("body"));
});

// Embed seam (`options`): defaults unchanged, and each field reaches the
// underlying provider unmodified. Rendered against `StubProvider` rather than
// the real fumadocs `RootProvider` so these assert on what `DocsProvider`
// forwards, not on fumadocs internals.

test("DocsProvider with no search/theme options forwards the same search config as before", () => {
  captured.props = undefined;
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider }}>
      <span>content</span>
    </DocsProvider>,
  );
  assert.ok(getCaptured(), "expected the stub provider to render");
  const search = getCaptured()?.search as { SearchDialog?: unknown; options?: unknown };
  assert.deepEqual(Object.keys(search).sort(), ["SearchDialog", "options"]);
  assert.deepEqual(search.options, { type: "static" });
  assert.ok(!("theme" in (getCaptured() ?? {})), "theme should be omitted, not undefined");
});

test("options.search.enabled and hotKey reach the provider's search prop", () => {
  captured.props = undefined;
  const hotKey = [{ display: "Ctrl K", key: "k" }];
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider, search: { enabled: false, hotKey } }}>
      <span>content</span>
    </DocsProvider>,
  );
  assert.equal(getCaptured()?.search?.enabled, false);
  assert.deepEqual(getCaptured()?.search?.hotKey, hotKey);
  // `options.type` stays `"static"` regardless of the other search fields.
  assert.deepEqual(getCaptured()?.search?.options, {
    type: "static",
  });
});

// The forwarded field is named `api` (not `from`, `url`, or `src`): verified
// against fumadocs-ui's `DefaultSearchDialog` props (the version pinned
// in the workspace catalog). A fumadocs upgrade that
// renames this field must re-check this mapping in `buildSearchProp`.
test("options.search.from reaches the static search client's index URL", () => {
  captured.props = undefined;
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider, search: { from: "/embed/api/search" } }}>
      <span>content</span>
    </DocsProvider>,
  );
  assert.deepEqual(getCaptured()?.search?.options, {
    type: "static",
    api: "/embed/api/search",
  });
});

test("options.theme reaches the provider's theme prop verbatim", () => {
  captured.props = undefined;
  const theme = { enabled: false, storageKey: "coder-docs-theme", nonce: "abc123" };
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider, theme }}>
      <span>content</span>
    </DocsProvider>,
  );
  assert.deepEqual(getCaptured()?.theme, theme);
});

test("options.provider replaces the default fumadocs RootProvider", () => {
  captured.props = undefined;
  const out = renderToFragment(
    <DocsProvider options={{ provider: StubProvider }}>
      <span>content</span>
    </DocsProvider>,
  );
  assert.ok(getCaptured(), "expected the stub provider to render instead of RootProvider");
  assert.equal(out.querySelector("[data-stub-provider='true']")?.textContent, "content");
});

test("a host's own provider keeps its framework link", () => {
  captured.props = undefined;
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider }}>
      <span />
    </DocsProvider>,
  );
  assert.ok(getCaptured(), "expected the stub provider to render");
  assert.equal(getCaptured()?.components, undefined);
});

test("the default Next provider gets the docs link", () => {
  const element = DocsProvider({ children: null });
  assert.equal(element.type, RootProvider);
  assert.equal(element.props.components?.Link, DocsLink);
});

test("options.search.hybrid swaps in the hybrid search dialog", () => {
  renderToStaticMarkup(
    <DocsProvider options={{ provider: StubProvider, search: { hybrid: true } }}>
      <span />
    </DocsProvider>,
  );
  assert.ok((getCaptured()?.search as { SearchDialog?: unknown })?.SearchDialog);
  assert.deepEqual((getCaptured()?.search as { options?: unknown })?.options, { type: "static" });
});
