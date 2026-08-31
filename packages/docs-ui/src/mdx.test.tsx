import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import type { AnchorHTMLAttributes, ElementType, ImgHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// fumadocs-ui's ImageZoom (pulled in by the MDX map below) imports a .css file,
// which the Node test runner cannot load. Register a module hook that resolves
// any .css import to an empty module, then import the component map dynamically
// so the hook is in place first. Kept local to this file so it needs no change
// to the shared jsdom preload or test script.
register(
  `data:text/javascript,${encodeURIComponent(
    "export async function load(url, context, next) {" +
      "if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };" +
      "return next(url, context);" +
      "}",
  )}`,
  import.meta.url,
);

const { getMDXComponents } = await import("./mdx");

// These render the real `a` and `img` components from the MDX map to static
// HTML and assert on what ships. `a` is exercised through the public
// `getMDXComponents` seam: the page passes Fumadocs' relative-link resolver as
// `a`, so a stub stands in for it and marks the internal-routing branch.

function StubLink({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a data-internal="true" href={typeof href === "string" ? href : undefined} {...props}>
      {children}
    </a>
  );
}

function renderLink(href: string): string {
  const A = getMDXComponents({ a: StubLink }).a as ElementType;
  return renderToStaticMarkup(<A href={href}>link</A>);
}

test("a: external http(s) links open in a new tab with safe rel", () => {
  const out = renderLink("https://example.com/x");
  assert.match(out, /href="https:\/\/example\.com\/x"/);
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="noopener noreferrer"/);
  assert.doesNotMatch(out, /data-internal/);
});

test("a: relative links go through the internal resolver", () => {
  const out = renderLink("/docs/workspaces");
  assert.match(out, /data-internal="true"/);
  assert.match(out, /href="\/docs\/workspaces"/);
});

test("a: mailto links stay live through the internal resolver", () => {
  const out = renderLink("mailto:hi@coder.com");
  assert.match(out, /data-internal="true"/);
  assert.match(out, /href="mailto:hi@coder\.com"/);
});

test("a: javascript: href is neutralized (no live destination)", () => {
  const out = renderLink("javascript:alert(1)");
  assert.match(out, /<a[^>]*>link<\/a>/);
  assert.doesNotMatch(out, /href=/i);
  assert.doesNotMatch(out, /data-internal/);
  assert.doesNotMatch(out, /alert/i);
});

test("a: data: href is neutralized", () => {
  const out = renderLink("data:text/html,<script>alert(1)</script>");
  assert.doesNotMatch(out, /href=/i);
  assert.doesNotMatch(out, /data-internal/);
});

test("a: control-character obfuscated javascript: href is neutralized", () => {
  const out = renderLink("java\tscript:alert(1)");
  assert.doesNotMatch(out, /href=/i);
  assert.doesNotMatch(out, /alert/i);
});

function renderImg(extra: ImgHTMLAttributes<HTMLImageElement>): string {
  const Img = getMDXComponents().img as ElementType;
  return renderToStaticMarkup(
    <Img src="/images/a.png" alt="pic" width={64} title="t" {...extra} />,
  );
}

test("img: forwards the safe allowlist and lazy-loads", () => {
  const out = renderImg({});
  assert.match(out, /src="\/images\/a\.png"/);
  assert.match(out, /alt="pic"/);
  assert.match(out, /width="64"/);
  assert.match(out, /title="t"/);
  assert.match(out, /loading="lazy"/);
});

test("img: drops event handlers and arbitrary attributes", () => {
  // Shapes a raw `<img onerror=... class=... data-...>` would take. None of
  // these are on the allowlist, so none reach the rendered element.
  const dangerous = {
    onerror: "alert(1)",
    "data-evil": "x",
    className: "y",
  } as unknown as ImgHTMLAttributes<HTMLImageElement>;
  const out = renderImg(dangerous);
  assert.match(out, /src="\/images\/a\.png"/);
  assert.doesNotMatch(out, /onerror/i);
  assert.doesNotMatch(out, /data-evil/i);
  assert.doesNotMatch(out, /class="y"/);
  assert.doesNotMatch(out, /alert/i);
});
