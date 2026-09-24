import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { renderToFragment } from "../test/dom.js";

// The MDX map this file exercises pulls in fumadocs-ui's ImageZoom, which
// imports a .css file the Node test runner cannot load. Resolve any .css
// import to an empty module, then import the map dynamically so the hook is in
// place first (same approach as ./mdx.test.tsx).
register(
  `data:text/javascript,${encodeURIComponent(
    "export async function load(url, context, next) {" +
      "if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };" +
      "return next(url, context);" +
      "}",
  )}`,
  import.meta.url,
);

const { ArrowSquareOut, CaretDown } = await import("@phosphor-icons/react/ssr");
const { DropdownCaret, ExternalLinkMark } = await import("./icons.js");
const { getMDXComponents } = await import("./mdx.js");

function pathsOf(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll("path")].map((path) => path.getAttribute("d"));
}

test("both marks render as decorative glyphs with no accessible name", () => {
  // Rendered bare: the module sets `aria-hidden`, so a test that passed it
  // in would only be asserting its own prop.
  for (const [name, root] of [
    ["ExternalLinkMark", renderToFragment(<ExternalLinkMark />)],
    ["DropdownCaret", renderToFragment(<DropdownCaret />)],
  ] as const) {
    const svg = root.firstElementChild;
    assert.equal(svg?.tagName, "svg", `${name} renders an svg`);
    assert.equal(svg?.getAttribute("aria-hidden"), "true", `${name} is hidden from assistive tech`);
    // A glyph whose meaning is already carried by the text beside it must not
    // announce itself: no <title>, no label, and no img role that would make
    // one required.
    assert.equal(root.querySelector("title"), null, `${name} has no accessible name`);
    assert.equal(svg?.getAttribute("aria-label"), null, `${name} has no accessible name`);
    assert.equal(svg?.getAttribute("role"), null, `${name} has no accessible name`);
    assert.equal(svg?.getAttribute("style"), null, `${name} ships no inline style`);
    assert.ok(pathsOf(root).length > 0, `${name} draws something`);
  }
});

// The names in this module are the vocabulary; the Phosphor components behind
// them are the drawing. This is the one place the two are tied together, so
// swapping the re-exports - or quietly moving a name to a different glyph -
// fails here rather than silently changing what the docs say.
test("each name is pinned to the Phosphor glyph it stands for", () => {
  assert.deepEqual(
    pathsOf(renderToFragment(<ExternalLinkMark />)),
    pathsOf(renderToFragment(<ArrowSquareOut />)),
    "ExternalLinkMark draws ArrowSquareOut",
  );
  assert.deepEqual(
    pathsOf(renderToFragment(<DropdownCaret />)),
    pathsOf(renderToFragment(<CaretDown />)),
    "DropdownCaret draws CaretDown",
  );
  // And the two are not the same drawing, so the assertions above are telling
  // the names apart rather than both passing on one shared glyph.
  assert.notDeepEqual(
    pathsOf(renderToFragment(<ExternalLinkMark />)),
    pathsOf(renderToFragment(<DropdownCaret />)),
  );
});

test("the caller's classes reach the glyph, so each call site owns its own sizing", () => {
  const root = renderToFragment(<ExternalLinkMark className="ms-auto size-3.5" />);
  assert.equal(root.firstElementChild?.getAttribute("class"), "ms-auto size-3.5");
});

// The point of naming the vocabulary in ./icons.tsx is that one statement gets
// one glyph. This pins the prose half of that: an external prose link is
// marked with the same component the page's "Open in ..." dropdown uses, so a
// reader never sees two different "leaves the docs" marks on one page. The
// dropdown half is pinned by @coder/docs-next's own tests.
test("an external prose link is marked with the shared ExternalLinkMark", () => {
  const A = getMDXComponents().a as React.ElementType;
  const link = renderToFragment(<A href="https://example.com/x">link</A>);
  const mark = pathsOf(renderToFragment(<ExternalLinkMark />));
  assert.deepEqual(pathsOf(link), mark);
});
