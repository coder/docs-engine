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

const { getMDXComponents, prefixAssetPath } = await import("./mdx");
const { Callout } = await import("./callout");

test("the MDX map resolves Callout, which GitHub alerts compile to, to the branded one", () => {
  assert.equal(getMDXComponents().Callout, Callout);
});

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
  assert.match(out, /<span[^>]*>link<\/span>/);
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

test("a: C0-control-prefixed javascript: href is neutralized", () => {
  // Browsers strip leading C0 controls exactly as they strip tabs/newlines, so
  // "javascript:..." parses to a javascript: URL. The guard must fail
  // closed on it rather than classifying it as internal.
  const out = renderLink("javascript:alert(1)");
  assert.doesNotMatch(out, /href=/i);
  assert.doesNotMatch(out, /data-internal/);
  assert.doesNotMatch(out, /alert/i);
});

test("a: a neutralized link renders as a <span>, not an href-less <a>", () => {
  // An <a> without href is not a link and not focusable; a span is honest
  // about what shipped.
  const out = renderLink("javascript:alert(1)");
  assert.match(out, /^<span/);
  assert.doesNotMatch(out, /<a/);
});

test("a: protocol-relative hrefs get the external treatment", () => {
  // "//evil.example" is a cross-origin navigation; it must not render through
  // the internal resolver styled as an in-docs link.
  const out = renderLink("//evil.example/phish");
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="noopener noreferrer"/);
  assert.doesNotMatch(out, /data-internal/);
});

test("a: whitespace-masked protocol-relative hrefs get the external treatment", () => {
  // Browsers strip leading whitespace before parsing, so " //evil.com/x"
  // navigates cross-origin. Classifying the raw string would call it relative
  // and ship it with internal-link presentation (no icon, no target/rel) — an
  // internal-looking phishing link.
  const out = renderLink(" //evil.com/coder-login");
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="noopener noreferrer"/);
  assert.doesNotMatch(out, /data-internal/);
});

test("a: backslash-slashed https href gets the external treatment", () => {
  // Browsers normalize "https:\\host" to "https://host".
  const out = renderLink("https:\\\\evil.example\\x");
  assert.match(out, /target="_blank"/);
  assert.doesNotMatch(out, /data-internal/);
});

test("a: tel links stay live through the internal resolver", () => {
  const out = renderLink("tel:+18005551234");
  assert.match(out, /data-internal="true"/);
  assert.match(out, /href="tel:\+18005551234"/);
});

test("video: prefixes src and poster with the base path, keeps flags, and drops handlers", () => {
  const components = getMDXComponents(undefined, { assetBasePath: "/beta-docs" });
  const Video = components.video as ElementType;
  const Source = components.source as ElementType;
  const Track = components.track as ElementType;
  const out = renderToStaticMarkup(
    <Video
      poster="/images/poster.png"
      autoPlay=""
      playsInline=""
      loop=""
      muted=""
      onError="alert(1)"
    >
      <Source src="/images/demo.mp4" type="video/mp4" />
      <Track src="/images/demo.vtt" kind="captions" srcLang="en" default="" />
    </Video>,
  );
  const [video, source, track] = out
    .split("<")
    .filter((tag) => /^(video|source|track)\b/.test(tag));
  assert.match(video ?? "", /poster="\/beta-docs\/images\/poster\.png"/);
  // Raw-HTML boolean attributes arrive as "" and must still switch the flag on.
  // React writes these names in their DOM casing; HTML attribute names are
  // case-insensitive, so match them that way.
  assert.match(video ?? "", /\bautoplay=""/i);
  assert.match(video ?? "", /\bplaysinline=""/i);
  assert.match(video ?? "", /\bloop=""/);
  // Browsers only autoplay a muted video, so `muted` must reach the markup.
  assert.match(video ?? "", /\bmuted=""/);
  assert.doesNotMatch(out, /onError|alert/);
  assert.equal(source, 'source src="/beta-docs/images/demo.mp4" type="video/mp4"/>');
  assert.match(track ?? "", /src="\/beta-docs\/images\/demo\.vtt"/);
  assert.match(track ?? "", /kind="captions"/);
  assert.match(track ?? "", /\bsrclang="en"/i);
  assert.match(track ?? "", /\bdefault=""/);
});

test("source: prefixes every srcset candidate with the base path", () => {
  const Source = getMDXComponents(undefined, { assetBasePath: "/beta-docs" }).source as ElementType;
  const out = renderToStaticMarkup(
    <Source
      srcSet="/images/a-1x.png 1x, /images/a-2x.png 2x, https://cdn.example/a.png 3x"
      type="image/png"
    />,
  );
  assert.match(
    out,
    /srcset="\/beta-docs\/images\/a-1x\.png 1x, \/beta-docs\/images\/a-2x\.png 2x, https:\/\/cdn\.example\/a\.png 3x"/i,
  );
});

test("video: leaves absolute and already-prefixed sources alone at the root", () => {
  const Source = getMDXComponents().source as ElementType;
  const out = renderToStaticMarkup(<Source src="https://cdn.example/demo.mp4" type="video/mp4" />);
  assert.match(out, /src="https:\/\/cdn\.example\/demo\.mp4"/);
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

test("img: translates a valid align into a frame class instead of the deprecated attribute", () => {
  // Three published corpus pages use <img align=...>; the sanitizer admits it,
  // so the component must honor it — as layout on the wrapper, not by
  // forwarding the deprecated attribute.
  const out = renderImg({ align: "right" } as unknown as ImgHTMLAttributes<HTMLImageElement>);
  assert.match(out, /doc-image-frame doc-image-align-right/);
  assert.doesNotMatch(out, /align=/);
});

test("img: drops an align value outside left/center/right", () => {
  const out = renderImg({ align: "top" } as unknown as ImgHTMLAttributes<HTMLImageElement>);
  assert.doesNotMatch(out, /doc-image-align/);
  assert.doesNotMatch(out, /align=/);
});

test("img: forwards aria attributes the sanitizer admits", () => {
  const out = renderImg({ "aria-label": "architecture diagram" });
  assert.match(out, /aria-label="architecture diagram"/);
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

test("prefixAssetPath prefixes only root-relative paths that lack the base path", () => {
  assert.equal(prefixAssetPath("/images/a.png", "/beta-docs"), "/beta-docs/images/a.png");
  assert.equal(prefixAssetPath("/beta-docs/images/a.png", "/beta-docs"), "/beta-docs/images/a.png");
  assert.equal(prefixAssetPath("images/a.png", "/beta-docs"), "images/a.png");
  assert.equal(prefixAssetPath("./a.png", "/beta-docs"), "./a.png");
  assert.equal(
    prefixAssetPath("https://example.com/a.png", "/beta-docs"),
    "https://example.com/a.png",
  );
  assert.equal(prefixAssetPath("//evil.example/a.png", "/beta-docs"), "//evil.example/a.png");
  assert.equal(prefixAssetPath("/images/a.png", ""), "/images/a.png");
  assert.equal(prefixAssetPath(undefined, "/beta-docs"), undefined);
});

test("img renders under the configured asset base path", () => {
  const Img = getMDXComponents(undefined, { assetBasePath: "/beta-docs" }).img as ElementType<
    ImgHTMLAttributes<HTMLImageElement>
  >;
  const html = renderToStaticMarkup(<Img src="/images/logo.svg" alt="logo" />);
  assert.match(html, /src="\/beta-docs\/images\/logo\.svg"/);
  const RootImg = getMDXComponents().img as ElementType<ImgHTMLAttributes<HTMLImageElement>>;
  assert.match(
    renderToStaticMarkup(<RootImg src="/images/logo.svg" alt="logo" />),
    /src="\/images\/logo\.svg"/,
  );
});
