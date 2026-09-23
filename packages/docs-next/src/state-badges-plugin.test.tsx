import assert from "node:assert/strict";
import test from "node:test";
import { StateBadges } from "@coder/docs-ui";
import type { PageTreeBuilderContext } from "fumadocs-core/source";
import { renderToStaticMarkup } from "react-dom/server";
import { stateBadgesPlugin } from "./state-badges-plugin.js";

// The plugin's `file` transformer runs with fumadocs' builder context as
// `this`; only `storage.read` is consulted, so that is all the stand-in has.
function contextFor(files: Record<string, { format: string; data: Record<string, unknown> }>) {
  return {
    storage: { read: (path: string) => files[path] },
  } as unknown as PageTreeBuilderContext;
}

const item = (name: string) => ({ type: "page" as const, name, url: `/${name}` });

function transform(
  files: Record<string, { format: string; data: Record<string, unknown> }>,
  filePath?: string,
) {
  const plugin = stateBadgesPlugin();
  const file = plugin.transformPageTree?.file;
  assert.ok(file, "the plugin transforms page-tree files");
  return file.call(contextFor(files), item("users"), filePath);
}

test("a page with state gets the sidebar pills after its name", () => {
  const node = transform(
    {
      "admin/users.md": { format: "page", data: { title: "Users", state: ["premium", "beta"] } },
    },
    "admin/users.md",
  );
  const html = renderToStaticMarkup(<>{node.name}</>);
  assert.match(html, /^users<span class="docs-state-pill" data-state="premium"/);
  assert.match(html, /data-state="beta"[^>]*data-variant="sidebar"/);
  assert.doesNotMatch(html, /<a /, "no link inside the sidebar item's own anchor");
  assert.equal(
    html,
    renderToStaticMarkup(
      <>
        users
        <StateBadges states={["premium", "beta"]} variant="sidebar" />
      </>,
    ),
  );
});

test("a page without state, with an empty list, or with no file path is untouched", () => {
  const plain = transform({ "plain.md": { format: "page", data: { title: "Plain" } } }, "plain.md");
  assert.equal(plain.name, "users");
  const empty = transform({ "e.md": { format: "page", data: { title: "E", state: [] } } }, "e.md");
  assert.equal(empty.name, "users");
  const noPath = transform({});
  assert.equal(noPath.name, "users");
  const missing = transform({}, "gone.md");
  assert.equal(missing.name, "users");
});

test("a meta file, or a state that is not a list, is ignored", () => {
  const meta = transform(
    { "meta.json": { format: "meta", data: { state: ["premium"] } } },
    "meta.json",
  );
  assert.equal(meta.name, "users");
  const scalar = transform({ "s.md": { format: "page", data: { state: "premium" } } }, "s.md");
  assert.equal(scalar.name, "users");
});

test("the plugin is named so a loader's plugin list reads clearly", () => {
  assert.equal(stateBadgesPlugin().name, "coder:state-badges");
});
