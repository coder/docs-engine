import defaultMdxComponents from "fumadocs-ui/mdx";
import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";
import { Experimental, Premium, Var } from "./docs-context.js";
import { ExternalLinkMark } from "./icons.js";
import { OSTab } from "./os-tab.js";
import type { MDXComponents } from "mdx/types";
import type { AnchorHTMLAttributes, ElementType, ImgHTMLAttributes, ReactNode } from "react";

/**
 * Render children inline and ignore unknown attributes. Used as a stub for
 * Coder-specific tags that have no Fumadocs equivalent.
 */
function Passthrough({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

/**
 * MDX safety, defense-in-depth.
 *
 * The PRIMARY guard against build breakage is the content pipeline: the sync
 * step emits `.md` (not `.mdx`), and Fumadocs MDX compiles `.md` as plain
 * Markdown with NO JSX/expression parsing. So the corpus's raw custom tags
 * (`<children>`, `<workspace>`, ...) and literal `{...}` never reach the JSX
 * parser and cannot fail the build; in `.md` mode they resolve to inert raw
 * HTML elements.
 *
 * These stub components are a SECONDARY guard: if any document is ever treated
 * as MDX (renamed to `.mdx`, or a future config change), the unknown tags
 * resolve to an inert passthrough instead of throwing
 * "Expected component `X` to be defined".
 */
const stubComponents: MDXComponents = {
  children: Passthrough,
  Children: Passthrough,
};

// Doc images are copied into the bundle by the sync step and referenced by
// root-absolute paths (/images/...). Render a plain <img>: next/image needs a
// running server to optimize, which a static export does not have, and the
// bundle is meant to work fully offline.
//
// ImageZoom makes every image click-to-zoom. Passing the plain <img> as its
// children renders that <img> directly and skips ImageZoom's internal
// next/image code path, so the static, unoptimized image keeps working while
// the zoomed-in overlay still loads the same local source.
//
// The image is wrapped in a `.doc-image-frame`, which paints a Coder brand
// backdrop around the screenshot (see src/app/brand.css). The backdrop swaps
// between the light and dark brand images with the theme. A `<span>` with
// `display:block` is used (not a `<div>`) because Markdown renders images
// inside a `<p>`, and a block-level element there would be invalid nesting.

// The deprecated `<img align>` values the corpus actually uses. Translated to
// a class on the frame (layout belongs to the theme) rather than forwarded:
// React's ImgHTMLAttributes has no `align`, and the attribute is deprecated.
const IMG_ALIGN = new Set(["left", "center", "right"]);

type LocalImgProps = ImgHTMLAttributes<HTMLImageElement> & { align?: string };

/**
 * Prefix a root-relative asset URL with the site's base path.
 *
 * The sync writes corpus images as `/images/...`, and Next's `basePath`
 * config prefixes routes and `_next/` assets but not plain `<img src>`, so a
 * site served under `/beta-docs` would otherwise request `/images/...` from
 * the host's root. Only root-relative paths are touched: relative paths,
 * absolute URLs, protocol-relative `//host` forms, and paths that already
 * carry the base path pass through unchanged.
 */
export function prefixAssetPath(url: string | undefined, assetBasePath: string): string | undefined {
  if (url === undefined || assetBasePath === "") return url;
  if (!url.startsWith("/") || url.startsWith("//")) return url;
  if (url === assetBasePath || url.startsWith(`${assetBasePath}/`)) return url;
  return `${assetBasePath}${url}`;
}

function createLocalImg(assetBasePath: string) {
  return function LocalImg({ src, alt, width, height, title, align, ...rest }: LocalImgProps) {
    const url = prefixAssetPath(typeof src === "string" ? src : undefined, assetBasePath);
  // Forward only a safe allowlist instead of spreading `{...props}`: the corpus
  // is untrusted, and a raw `<img>` can carry an event handler (`onerror=...`)
  // or other attribute injection that a blind spread would hand straight to the
  // DOM. `src`/`alt` are handled explicitly; width/height/title are the layout
  // hints worth keeping, `align` is honored via the frame class below, and
  // `aria-*` (which the pipeline sanitizer deliberately admits on img) carries
  // accessibility metadata. `srcset` is deliberately absent: markdown images
  // never produce it and the sanitizer's img allowlist does not admit it.
  const aria = Object.fromEntries(
    Object.entries(rest as Record<string, unknown>).filter(([key]) => key.startsWith("aria-")),
  );
  const alignClass =
    typeof align === "string" && IMG_ALIGN.has(align) ? ` doc-image-align-${align}` : "";
  return (
    <span className={`doc-image-frame${alignClass}`}>
      <ImageZoom src={url}>
        <img
          {...aria}
          src={url}
          alt={alt ?? ""}
          width={width}
          height={height}
          title={title}
          loading="lazy"
        />
      </ImageZoom>
    </span>
  );
  };
}

// A URL is safe to hand to the internal link resolver when it is relative or
// uses a benign scheme; anything else (javascript:, data:, vbscript:, unknown
// schemes) is neutralized. The check fails closed: whitespace AND C0 controls
// are stripped before the scheme is read — browsers remove both when parsing,
// so `java\tscript:` and `\x01javascript:` alike parse as javascript: — and any
// scheme that then fails to match the allowlist is unsafe, rather than only
// schemes the regex happened to recognize.
//
// External = absolute http(s) or protocol-relative, in slash or backslash form
// (browsers normalize `\` to `/`). Protocol-relative `//host` is cross-origin
// and must get the external treatment, not internal-link styling.
//
// SAFE_SCHEMES mirrors `coderSanitizeSchema.protocols.href` in
// @coder/docs-transforms (GitHub's list plus tel). docs-ui deliberately has no
// dependency on docs-transforms, so the parity is pinned by tests in both
// packages rather than a shared import; change them together.
const EXTERNAL_HREF = /^(https?:)?[\\/]{2}/i;
const SAFE_SCHEMES = new Set(["http", "https", "irc", "ircs", "mailto", "xmpp", "tel"]);

// Every classification below runs on this cleaned form, never on the raw href:
// browsers strip whitespace and C0 controls when parsing, so a guard reading
// the raw string sees a different URL than the one the browser navigates to
// (`" //evil.example"` is relative raw but protocol-relative once parsed).
function cleanHref(href: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping C0 controls is deliberate - browsers strip them when parsing URLs, so the guard must too
  return href.replace(/[\u0000-\u0020\u007f]+/g, "");
}

function hasUnsafeScheme(cleaned: string): boolean {
  const delim = cleaned.search(/[:/?#\\]/);
  if (delim === -1 || cleaned[delim] !== ":") {
    // No scheme before the first path/query/fragment delimiter: relative URL.
    return false;
  }
  return !SAFE_SCHEMES.has(cleaned.slice(0, delim).toLowerCase());
}

// External links open in a new tab, flagged with the shared
// `ExternalLinkMark` (refer to `./icons.ts`) so it is clear the link leaves
// the docs. Internal links delegate to `InternalLink` (the page passes
// Fumadocs' relative-link resolver as `a`), preserving client-side navigation
// and relative-path resolution. Fumadocs already opens external links in a new
// tab; this adds the trailing icon affordance.
function createDocsLink(InternalLink: ElementType) {
  return function DocsLink({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
    const url = typeof href === "string" ? href : undefined;
    // Classify on the cleaned string, exactly like the unsafe-scheme check: a
    // whitespace-masked protocol-relative href (`" //evil.example"`) is a raw
    // string the EXTERNAL_HREF regex calls relative, but the browser strips
    // the space and navigates cross-origin — it must get the external
    // treatment (icon, new tab, safe rel), not internal presentation.
    const cleaned = url !== undefined ? cleanHref(url) : undefined;
    if (cleaned !== undefined && EXTERNAL_HREF.test(cleaned)) {
      return (
        // Spread caller props first so the safe external-link defaults below
        // (target/rel) always win over any same-named attribute in props.
        <a {...props} href={url} target="_blank" rel="noopener noreferrer">
          {children}
          <ExternalLinkMark aria-hidden className="ml-0.5 inline size-3.5 align-text-top" />
        </a>
      );
    }
    if (cleaned !== undefined && hasUnsafeScheme(cleaned)) {
      // Neutralize a script-capable href rather than passing it to the internal
      // resolver, which would emit a live `<a href="javascript:...">`. Render a
      // <span> — an href-less <a> is not a link and not focusable, so a span is
      // honest about what shipped. This branch firing means a doc needs
      // editing; the warning surfaces it in the static-export build log (file
      // attribution is not knowable at this layer — the pipeline sanitizer is
      // where per-file reporting belongs).
      console.warn(`[docs-ui] neutralized unsafe link href: ${JSON.stringify(url)}`);
      return <span className={props.className}>{children}</span>;
    }
    return (
      <InternalLink href={href} {...props}>
        {children}
      </InternalLink>
    );
  };
}

export interface MdxComponentOptions {
  /** Base path the site is served under (`""` for the root); refer to `prefixAssetPath`. */
  assetBasePath?: string;
}

export function getMDXComponents(components?: MDXComponents, options: MdxComponentOptions = {}) {
  const assetBasePath = options.assetBasePath ?? "";
  // The docs page passes `a` as Fumadocs' relative-link resolver. Pull it out
  // and wrap it so external links get the new-tab + icon treatment while
  // internal links keep that resolver; set `a` last so the wrapper wins.
  const { a: providedLink, ...rest } = components ?? {};
  const InternalLink = (providedLink ?? defaultMdxComponents.a ?? "a") as ElementType;
  return {
    ...defaultMdxComponents,
    ...stubComponents,
    Accordions,
    Accordion,
    Tabs,
    Tab,
    OSTab,
    Premium,
    PremiumCallout,
    PremiumNote,
    Experimental,
    ExperimentalNote,
    Var,
    img: createLocalImg(assetBasePath),
    ...rest,
    a: createDocsLink(InternalLink),
  } satisfies MDXComponents;
}
