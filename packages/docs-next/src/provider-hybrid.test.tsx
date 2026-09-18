import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsProvider } from "./provider.js";

test("hybrid search is an explicit opt-in and uses the native provider's lazy dialog seam", () => {
  let captured: { search?: Record<string, unknown> } = {};
  function Provider({ children, search }: { children?: ReactNode; search?: unknown }) {
    captured = { search: search as Record<string, unknown> };
    return <>{children}</>;
  }
  renderToStaticMarkup(
    <DocsProvider
      options={{ provider: Provider, search: { hybrid: true, from: "/beta-docs/api/search" } }}
    >
      content
    </DocsProvider>,
  );
  assert.ok(captured.search?.SearchDialog);
  assert.equal(captured.search?.preload, false);
  assert.deepEqual(captured.search?.options, { type: "static", api: "/beta-docs/api/search" });
});
