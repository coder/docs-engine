import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsProvider } from "./provider.js";
import { DocsShell } from "./shell.js";
import type { DocsSource } from "./types.js";

// A minimal stand-in for a Fumadocs loader output, matching the mocks in
// index.test.ts / versioned.test.ts: only the members `DocsLayout`/`DocsShell`
// touch (`pageTree`), cast to `DocsSource`.
const mockSource = {
  getPage: () => undefined,
  generateParams: () => [],
  pageTree: { name: "Docs", children: [] },
} as unknown as DocsSource;

// `DocsShell` always renders fumadocs' Next `DocsLayout`, whose sidebar (via
// the Next `RootProvider`) reads `next/navigation`'s `usePathname`/`useRouter`/
// `useParams`. Outside a real Next request — as in this `node:test` run under
// `renderToStaticMarkup` — those hooks read a request-scoped store that
// doesn't exist and suspend indefinitely rather than throwing. `test/setup.mjs`
// registers `test/mock-next-navigation.mjs`, an ESM loader hook that replaces
// just those three hooks with no-op stubs (everything else `next/navigation`
// exports, e.g. `notFound`, passes through to the real module unchanged) so
// `DocsLayout` can render in this environment at all.

test("DocsShell renders with default options", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.match(out, /page content/);
});

test("DocsShell throws when providerOptions carries a provider override", () => {
  // Not expressible in TypeScript (providerOptions is typed without `provider`
  // — refer to `DocsShellProviderOptions`); this exercises the runtime guard
  // that catches a JS caller or a type-assertion past that.
  const providerOptions = { provider: () => null } as unknown as Parameters<
    typeof DocsShell
  >[0]["providerOptions"];
  assert.throws(
    () =>
      renderToStaticMarkup(
        <DocsShell source={mockSource} providerOptions={providerOptions}>
          <p>page content</p>
        </DocsShell>,
      ),
    /DocsShell renders fumadocs' Next\.js DocsLayout.*requires the Next provider/,
  );
});

test("DocsShell renders with search disabled", () => {
  const out = renderToStaticMarkup(
    <DocsShell source={mockSource} providerOptions={{ search: { enabled: false } }}>
      <p>page content</p>
    </DocsShell>,
  );
  assert.match(out, /page content/);
});

test("DocsShell accepts a topBanner and places it before the layout", () => {
  // The shell's element tree is inspected without rendering DocsLayout (see the
  // file header): the returned element must be DocsProvider, and its first
  // child must be the top-banner wrapper carrying the passed topBanner.
  const element = DocsShell({
    source: { pageTree: { name: "root", children: [] } } as never,
    children: null,
    topBanner: <span data-testid="banner">beta</span>,
  }) as unknown as { type: unknown; props: { children: unknown } };
  assert.equal(element.type, DocsProvider);
  const children = element.props.children as {
    props?: {
      "data-top-banner"?: string;
      className?: string;
      children?: { props?: { "data-testid"?: string } };
    };
  }[];
  const first = Array.isArray(children) ? children[0] : children;
  assert.equal(first?.props?.["data-top-banner"], "");
  // The slot carries no layout of its own: the banner inside it floats.
  assert.equal(first?.props?.className, undefined);
  assert.equal(first?.props?.children?.props?.["data-testid"], "banner");
});
