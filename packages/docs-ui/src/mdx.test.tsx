import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { type AnchorHTMLAttributes, type ElementType, type ImgHTMLAttributes, act } from "react";
import { createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { stubMediaPlayback } from "../test/media.js";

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

function renderLink(href: string): Element {
  const A = getMDXComponents({ a: StubLink }).a as ElementType;
  const root = renderToFragment(<A href={href}>link</A>);
  const element = root.firstElementChild;
  assert.ok(element, "the link component renders one element");
  return element;
}

// Scans every element in the tree, not just the root, so a leaked value in a
// descendant (or in an unexpected attribute) is still caught.
function anyAttributeIncludes(root: ParentNode, needle: string): boolean {
  const lowered = needle.toLowerCase();
  const elements =
    root instanceof Element
      ? [root, ...root.querySelectorAll("*")]
      : [...root.querySelectorAll("*")];
  return elements.some((el) =>
    [...el.attributes].some((attr) => attr.value.toLowerCase().includes(lowered)),
  );
}

test("a: external http(s) links open in a new tab with safe rel", () => {
  const el = renderLink("https://example.com/x");
  assert.equal(el.getAttribute("href"), "https://example.com/x");
  assert.equal(el.getAttribute("target"), "_blank");
  assert.equal(el.getAttribute("rel"), "noopener noreferrer");
  assert.equal(el.getAttribute("data-internal"), null);
});

test("a: relative links go through the internal resolver", () => {
  const el = renderLink("/docs/workspaces");
  assert.equal(el.getAttribute("data-internal"), "true");
  assert.equal(el.getAttribute("href"), "/docs/workspaces");
});

test("a: mailto links stay live through the internal resolver", () => {
  const el = renderLink("mailto:hi@coder.com");
  assert.equal(el.getAttribute("data-internal"), "true");
  assert.equal(el.getAttribute("href"), "mailto:hi@coder.com");
});

test("a: javascript: href is neutralized (no live destination)", () => {
  const el = renderLink("javascript:alert(1)");
  assert.equal(el.tagName, "SPAN");
  assert.equal(el.textContent, "link");
  assert.equal(el.getAttribute("href"), null);
  assert.equal(el.getAttribute("data-internal"), null);
  assert.equal(el.querySelector("[href], [data-internal]"), null);
  assert.ok(!anyAttributeIncludes(el, "alert") && !el.textContent?.toLowerCase().includes("alert"));
});

test("a: data: href is neutralized", () => {
  const el = renderLink("data:text/html,<script>alert(1)</script>");
  assert.equal(el.getAttribute("href"), null);
  assert.equal(el.getAttribute("data-internal"), null);
  assert.equal(el.querySelector("[href], [data-internal]"), null);
});

test("a: control-character obfuscated javascript: href is neutralized", () => {
  const el = renderLink("java\tscript:alert(1)");
  assert.equal(el.getAttribute("href"), null);
  assert.equal(el.querySelector("[href], [data-internal]"), null);
  assert.ok(!anyAttributeIncludes(el, "alert") && !el.textContent?.toLowerCase().includes("alert"));
});

test("a: C0-control-prefixed javascript: href is neutralized", () => {
  // Browsers strip leading C0 controls exactly as they strip tabs/newlines, so
  // "\x01javascript:..." parses to a javascript: URL. The guard must fail
  // closed on it rather than classifying it as internal.
  const el = renderLink("\x01javascript:alert(1)");
  assert.equal(el.getAttribute("href"), null);
  assert.equal(el.getAttribute("data-internal"), null);
  assert.equal(el.querySelector("[href], [data-internal]"), null);
  assert.ok(!anyAttributeIncludes(el, "alert") && !el.textContent?.toLowerCase().includes("alert"));
});

test("a: a raw-HTML anchor with no href stays a bare target, not a link to #", () => {
  // fumadocs' Link defaults a missing href to "#", which made every corpus
  // `<a id="x"></a>` an empty, focusable link back to the top of the page.
  function DefaultingLink({
    href = "#",
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement>) {
    return (
      <a data-internal="true" href={href} {...props}>
        {children}
      </a>
    );
  }
  const A = getMDXComponents({ a: DefaultingLink }).a as ElementType;
  const root = renderToFragment(<A id="user-content-working-hours" />);
  const element = root.firstElementChild;
  assert.equal(element?.tagName, "A");
  assert.equal(element?.id, "user-content-working-hours");
  assert.equal(element?.hasAttribute("href"), false);
  assert.equal(element?.getAttribute("data-internal"), null);
});

test("a: a neutralized link renders as a <span>, not an href-less <a>", () => {
  // An <a> without href is not a link and not focusable; a span is honest
  // about what shipped.
  const el = renderLink("javascript:alert(1)");
  assert.equal(el.tagName, "SPAN");
  assert.equal(el.querySelector("a"), null);
});

test("a: protocol-relative hrefs get the external treatment", () => {
  // "//evil.example" is a cross-origin navigation; it must not render through
  // the internal resolver styled as an in-docs link.
  const el = renderLink("//evil.example/phish");
  assert.equal(el.getAttribute("target"), "_blank");
  assert.equal(el.getAttribute("rel"), "noopener noreferrer");
  assert.equal(el.getAttribute("data-internal"), null);
});

test("a: whitespace-masked protocol-relative hrefs get the external treatment", () => {
  // Browsers strip leading whitespace before parsing, so " //evil.com/x"
  // navigates cross-origin. Classifying the raw string would call it relative
  // and ship it with internal-link presentation (no icon, no target/rel), an
  // internal-looking phishing link.
  const el = renderLink(" //evil.com/coder-login");
  assert.equal(el.getAttribute("target"), "_blank");
  assert.equal(el.getAttribute("rel"), "noopener noreferrer");
  assert.equal(el.getAttribute("data-internal"), null);
});

test("a: backslash-slashed https href gets the external treatment", () => {
  // Browsers normalize "https:\\host" to "https://host".
  const el = renderLink("https:\\\\evil.example\\x");
  assert.equal(el.getAttribute("target"), "_blank");
  assert.equal(el.getAttribute("data-internal"), null);
});

test("a: tel links stay live through the internal resolver", () => {
  const el = renderLink("tel:+18005551234");
  assert.equal(el.getAttribute("data-internal"), "true");
  assert.equal(el.getAttribute("href"), "tel:+18005551234");
});

test("video: prefixes src and poster with the base path, keeps flags, and drops handlers", () => {
  const components = getMDXComponents(undefined, { assetBasePath: "/beta-docs" });
  const Video = components.video as ElementType;
  const Source = components.source as ElementType;
  const Track = components.track as ElementType;
  const root = renderToFragment(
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
  const video = root.querySelector("video");
  const source = root.querySelector("source");
  const track = root.querySelector("track");
  assert.ok(video && source && track, "video, source, and track all render");
  assert.equal(video.getAttribute("poster"), "/beta-docs/images/poster.png");
  // Raw-HTML boolean attributes arrive as "" and must still switch the flag on.
  // Autoplay is started after mount (see local-video.test.tsx), never in the markup.
  assert.ok(!video.hasAttribute("autoplay"));
  assert.ok(video.hasAttribute("controls"), "controls are on even though the source had none");
  assert.ok(video.hasAttribute("playsinline"));
  assert.ok(video.hasAttribute("loop"));
  // Browsers only autoplay a muted video, so `muted` must reach the markup.
  assert.ok(video.hasAttribute("muted"));
  assert.equal(video.getAttribute("onerror"), null);
  assert.ok(!anyAttributeIncludes(root, "alert"));
  assert.deepEqual(
    [...source.attributes].map((attr) => attr.name).sort(),
    ["src", "type"],
    "the source carries only the attributes it was given",
  );
  assert.equal(source.getAttribute("src"), "/beta-docs/images/demo.mp4");
  assert.equal(source.getAttribute("type"), "video/mp4");
  assert.equal(track.getAttribute("src"), "/beta-docs/images/demo.vtt");
  assert.equal(track.getAttribute("kind"), "captions");
  assert.equal(track.getAttribute("srclang"), "en");
  assert.ok(track.hasAttribute("default"));
});

// Mounted, because autoplay is started by an effect and never appears in the static markup.
async function playsWhenMounted(autoPlay: string | undefined): Promise<number> {
  const Video = getMDXComponents().video as ElementType;
  const media = stubMediaPlayback();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Video src="/images/demo.mp4" autoPlay={autoPlay} muted="" />);
    });
    return media.plays;
  } finally {
    await act(async () => {
      root.unmount();
    });
    media.restore();
  }
}

test("video: a raw-HTML autoplay flag starts playback once mounted", async () => {
  assert.equal(await playsWhenMounted(""), 1);
});

test("video: no autoplay flag means no playback once mounted", async () => {
  assert.equal(await playsWhenMounted(undefined), 0);
});

test("source: prefixes every srcset candidate with the base path", () => {
  const Source = getMDXComponents(undefined, { assetBasePath: "/beta-docs" }).source as ElementType;
  const root = renderToFragment(
    <Source
      srcSet="/images/a-1x.png 1x, /images/a-2x.png 2x, https://cdn.example/a.png 3x"
      type="image/png"
    />,
  );
  assert.equal(
    root.querySelector("source")?.getAttribute("srcset"),
    "/beta-docs/images/a-1x.png 1x, /beta-docs/images/a-2x.png 2x, https://cdn.example/a.png 3x",
  );
});

test("video: leaves absolute and already-prefixed sources alone at the root", () => {
  const Source = getMDXComponents().source as ElementType;
  const root = renderToFragment(<Source src="https://cdn.example/demo.mp4" type="video/mp4" />);
  assert.equal(root.querySelector("source")?.getAttribute("src"), "https://cdn.example/demo.mp4");
});

function renderImg(extra: ImgHTMLAttributes<HTMLImageElement>): DocumentFragment {
  const Img = getMDXComponents().img as ElementType;
  return renderToFragment(<Img src="/images/a.png" alt="pic" width={64} title="t" {...extra} />);
}

test("img: forwards the safe allowlist and lazy-loads", () => {
  const root = renderImg({});
  const img = root.querySelector("img");
  assert.ok(img, "the img renders");
  assert.equal(img.getAttribute("src"), "/images/a.png");
  assert.equal(img.getAttribute("alt"), "pic");
  assert.equal(img.getAttribute("width"), "64");
  assert.equal(img.getAttribute("title"), "t");
  assert.equal(img.getAttribute("loading"), "lazy");
});

test("img: translates a valid align into a frame class instead of the deprecated attribute", () => {
  // Three published corpus pages use <img align=...>; the sanitizer admits it,
  // so the component must honor it — as layout on the wrapper, not by
  // forwarding the deprecated attribute.
  const root = renderImg({ align: "right" } as unknown as ImgHTMLAttributes<HTMLImageElement>);
  const frame = root.querySelector(".doc-image-frame");
  assert.ok(frame, "wraps the image in a frame");
  assert.ok(frame.classList.contains("doc-image-align-right"));
  assert.equal(root.querySelector("[align]"), null);
});

test("img: drops an align value outside left/center/right", () => {
  const root = renderImg({ align: "top" } as unknown as ImgHTMLAttributes<HTMLImageElement>);
  const frame = root.querySelector(".doc-image-frame");
  assert.ok(frame, "still wraps the image in a frame");
  assert.equal(
    [...frame.classList].some((c) => c.startsWith("doc-image-align-")),
    false,
    "no align class for an unrecognized value",
  );
  assert.equal(root.querySelector("[align]"), null);
});

test("img: forwards aria attributes the sanitizer admits", () => {
  const root = renderImg({ "aria-label": "architecture diagram" });
  assert.equal(root.querySelector("img")?.getAttribute("aria-label"), "architecture diagram");
});

test("img: drops event handlers and arbitrary attributes", () => {
  // Shapes a raw `<img onerror=... class=... data-...>` would take. None of
  // these are on the allowlist, so none reach the rendered element.
  const dangerous = {
    onerror: "alert(1)",
    "data-evil": "x",
    className: "y",
  } as unknown as ImgHTMLAttributes<HTMLImageElement>;
  const root = renderImg(dangerous);
  const img = root.querySelector("img");
  assert.ok(img, "the img renders");
  assert.equal(img.getAttribute("src"), "/images/a.png");
  assert.equal(img.getAttribute("onerror"), null);
  assert.equal(img.getAttribute("data-evil"), null);
  assert.equal(root.querySelector(".y"), null);
  assert.ok(!anyAttributeIncludes(root, "alert"));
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
  const root = renderToFragment(<Img src="/images/logo.svg" alt="logo" />);
  assert.equal(root.querySelector("img")?.getAttribute("src"), "/beta-docs/images/logo.svg");
  const RootImg = getMDXComponents().img as ElementType<ImgHTMLAttributes<HTMLImageElement>>;
  const rootFragment = renderToFragment(<RootImg src="/images/logo.svg" alt="logo" />);
  assert.equal(rootFragment.querySelector("img")?.getAttribute("src"), "/images/logo.svg");
});

test("every code block's scroll area is a keyboard-scrollable region with its own name", () => {
  // Shaped like the corpus: an untitled shell block, a titled file, and a second untitled block.
  const Pre = getMDXComponents().pre as ElementType;
  const root = renderToFragment(
    <>
      <Pre>
        <code>coder server</code>
      </Pre>
      <Pre title="coder.yaml">
        <code>accessURL: https://coder.example.com</code>
      </Pre>
      <Pre>
        <code>coder login</code>
      </Pre>
    </>,
  );
  const regions = [...root.querySelectorAll("figure > [role='region']")];
  assert.equal(regions.length, 3);
  assert.deepEqual(
    regions.map((region) => region.getAttribute("aria-label")),
    ["Code block 1", "Code block 2: coder.yaml", "Code block 3"],
  );
  for (const region of regions) assert.equal(region.getAttribute("tabindex"), "0");
  assert.equal(
    regions[1]?.querySelector("pre code")?.textContent,
    "accessURL: https://coder.example.com",
  );
});

test("the numbering starts over for each page's component map", () => {
  const first = getMDXComponents().pre as ElementType;
  const second = getMDXComponents().pre as ElementType;
  const label = (Pre: ElementType) =>
    renderToFragment(<Pre>x</Pre>)
      .querySelector("[role='region']")
      ?.getAttribute("aria-label");
  assert.equal(label(first), "Code block 1");
  assert.equal(label(second), "Code block 1");
});

test("a refused copy from a code block in the MDX map leaves no unhandled rejection", async (t) => {
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async () => {
        throw new DOMException(
          "Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
          "NotAllowedError",
        );
      },
    },
    configurable: true,
  });
  const Pre = getMDXComponents().pre as ElementType;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () =>
    root.render(
      <Pre>
        <code>coder login</code>
      </Pre>,
    ),
  );
  const button = container.querySelector("figure button");
  assert.ok(button);
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => new Promise((resolve) => setImmediate(resolve)));
  assert.equal(button.getAttribute("data-checked"), null);
});

test("the MDX map renders tables through the keyboard-scrollable wrapper", () => {
  const Table = getMDXComponents().table as ElementType;
  const root = renderToFragment(
    <Table>
      <tbody>
        <tr>
          <td>cell</td>
        </tr>
      </tbody>
    </Table>,
  );
  const wrapper = root.firstElementChild;
  assert.ok(wrapper);
  assert.ok(wrapper.hasAttribute("data-scroll-table"));
  assert.ok(wrapper.classList.contains("overflow-auto"));
  assert.equal(wrapper.querySelector(":scope > table td")?.textContent, "cell");
});

test("the MDX map renders headings as plain text followed by a # section link", () => {
  const components = getMDXComponents();
  for (const level of ["h2", "h3", "h4"] as const) {
    const H = components[level] as ElementType;
    const heading = renderToFragment(<H id="next-steps">Next steps</H>).querySelector(level);
    assert.ok(heading, level);
    assert.equal(heading.querySelector("a, button"), null, `${level} holds no control`);
    const anchor = heading.nextElementSibling;
    assert.ok(anchor?.hasAttribute("data-heading-anchor"), `${level} is followed by its # link`);
    assert.equal(anchor?.getAttribute("href"), "#next-steps");
  }
});

test("the MDX map renders a Card as a link with its title heading and description", () => {
  const Cards = getMDXComponents().Cards as ElementType;
  const Card = getMDXComponents().Card as ElementType;
  const root = renderToFragment(
    <Cards>
      <Card title="Install" href="/install">
        <p>Start here.</p>
      </Card>
    </Cards>,
  );
  const link = root.querySelector("a");
  assert.equal(link?.getAttribute("href"), "/install");
  assert.equal(root.querySelector("h3")?.textContent, "Install");
  assert.equal(link?.querySelector("p")?.textContent, "Start here.");
});

test("the MDX map marks an external Card as opening in a new tab, like a prose link", () => {
  const Card = getMDXComponents().Card as ElementType;
  const root = renderToFragment(
    <Card title="Docs" href="https://coder.com/docs">
      <p>Read more.</p>
    </Card>,
  );
  const link = root.querySelector("a");
  assert.equal(link?.getAttribute("target"), "_blank");
  assert.equal(link?.getAttribute("rel"), "noreferrer noopener");
  assert.ok(link?.querySelector("h3 svg[aria-hidden='true']"));
  assert.equal(link?.querySelector("h3 .sr-only")?.textContent, " (opens in a new tab)");
  assert.equal(link?.querySelector("h3")?.textContent, "Docs (opens in a new tab)");
});

test("the MDX map marks a protocol-relative Card as external", () => {
  const Card = getMDXComponents().Card as ElementType;
  const root = renderToFragment(<Card title="Out" href="//example.com/x" />);
  assert.equal(root.querySelectorAll("h3 svg").length, 1);
});

test("the MDX map leaves an internal Card without the external cue", () => {
  const Card = getMDXComponents().Card as ElementType;
  const root = renderToFragment(<Card title="Install" href="/install" />);
  assert.equal(root.querySelectorAll("svg").length, 0);
  assert.equal(root.querySelectorAll(".sr-only").length, 0);
  assert.equal(root.querySelector("h3")?.textContent, "Install");
});
