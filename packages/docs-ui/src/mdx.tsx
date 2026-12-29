import type { MdxComponentName } from "@coder/docs-config/client";
import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Pre } from "fumadocs-ui/components/codeblock";
import { Card, Cards } from "fumadocs-ui/components/card";
import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type {
  AnchorHTMLAttributes,
  ComponentProps,
  ElementType,
  ImgHTMLAttributes,
  ReactNode,
  SourceHTMLAttributes,
  TrackHTMLAttributes,
  VideoHTMLAttributes,
} from "react";
import { ExperimentalNote, PremiumCallout, PremiumNote } from "./annotations.js";
import { Callout } from "./callout.js";
import { CodeBlock } from "./code-block.js";
import { Experimental, Premium, Var } from "./docs-context.js";
import { ExternalLink } from "./external-link.js";
import { Heading } from "./heading.js";
import { ExternalLinkMark } from "./icons.js";
import { LocalVideoPlayer } from "./local-video.js";
import { OSTab } from "./os-tab.js";
import { ReleasesTable } from "./releases-table.js";
import { ScrollTable } from "./scroll-table.js";
import { Tab, Tabs } from "./tabs.js";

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
const stubComponents = {
  children: Passthrough,
  Children: Passthrough,
} satisfies MDXComponents;

// An external card gets the same mark as a prose link, plus text for screen readers.
function DocsCard({ title, href, ...props }: ComponentProps<typeof Card>) {
  const external = typeof href === "string" && EXTERNAL_HREF.test(cleanHref(href));
  return (
    <Card
      {...props}
      href={href}
      title={
        external ? (
          <>
            {title}
            <ExternalLinkMark className="ml-0.5 inline size-3.5 align-text-top" />
            <span className="sr-only"> (opens in a new tab)</span>
          </>
        ) : (
          title
        )
      }
    />
  );
}

// The sync's prose-placeholder check exempts exactly these names.
const engineComponents = {
  ...stubComponents,
  Callout,
  Accordions,
  Accordion,
  Cards,
  Card: DocsCard,
  Tabs,
  Tab,
  OSTab,
  Premium,
  PremiumCallout,
  PremiumNote,
  Experimental,
  ExperimentalNote,
  Var,
  ReleasesTable,
} satisfies Record<MdxComponentName, ElementType>;

// Doc images are copied into the bundle by the sync step and referenced by
// root-absolute paths under their version's own prefix (/images/... for the
// root version, /@main/images/... or /v2.38/images/... otherwise). Render a plain <img>: next/image needs a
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

// The `aria-*` attributes the pipeline sanitizer admits on media elements; the
// only part of an untrusted element's rest-props worth forwarding.
function ariaProps(rest: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(rest).filter(([key]) => key.startsWith("aria-")));
}

// A boolean attribute written in raw HTML (`<video autoplay>`) reaches the
// component as `""`, which React would treat as false; present means on. That
// is HTML's own rule for boolean attributes, so `controls="false"` also means
// on, exactly as it does in a browser.
function flag(value: unknown): boolean | undefined {
  return value === undefined || value === null || value === false ? undefined : true;
}

/**
 * Prefix a root-relative asset URL with the site's base path.
 *
 * The sync writes corpus images as `/images/...` (under the version's own
 * prefix, such as `/@main/images/...`, for a non-root version), and Next's `basePath`
 * config prefixes routes and `_next/` assets but not plain `<img src>`, so a
 * site served under `/beta-docs` would otherwise request `/images/...` from
 * the host's root. Only root-relative paths are touched: relative paths,
 * absolute URLs, protocol-relative `//host` forms, and paths that already
 * carry the base path pass through unchanged.
 */
export function prefixAssetPath(
  url: string | undefined,
  assetBasePath: string,
): string | undefined {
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
    const aria = ariaProps(rest as Record<string, unknown>);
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
  // oxlint-disable-next-line no-control-regex -- stripping C0 controls is deliberate: browsers strip them when parsing URLs, so the guard must too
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
// `ExternalLinkMark` (refer to `./icons.tsx`) so it is clear the link leaves
// the docs. Internal links delegate to `InternalLink` (the page passes
// Fumadocs' relative-link resolver as `a`), preserving client-side navigation
// and relative-path resolution. Fumadocs already opens external links in a new
// tab; this adds the trailing icon affordance.
function createDocsLink(InternalLink: ElementType) {
  return function DocsLink({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
    const url = typeof href === "string" ? href : undefined;
    // A raw `<a id>` target: fumadocs' Link would give it `href="#"`.
    if (url === undefined) return <a {...props}>{children}</a>;
    // Classify on the cleaned string, exactly like the unsafe-scheme check: a
    // whitespace-masked protocol-relative href (`" //evil.example"`) is a raw
    // string the EXTERNAL_HREF regex calls relative, but the browser strips
    // the space and navigates cross-origin — it must get the external
    // treatment (icon, new tab, safe rel), not internal presentation.
    const cleaned = url !== undefined ? cleanHref(url) : undefined;
    if (cleaned !== undefined && EXTERNAL_HREF.test(cleaned)) {
      return (
        <ExternalLink {...props} href={url}>
          {children}
        </ExternalLink>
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

/**
 * `<video>`, its `<source>` children, and `<track>` captions: the same
 * base-path prefix `LocalImg` applies, on `src` and `poster`, with the same
 * forwarded allowlist (mirroring the sanitizer's) instead of a blind spread.
 * The corpus writes screencasts as raw HTML, so these arrive as elements.
 * Controls are always shown, and autoplay is left to `LocalVideoPlayer`,
 * which skips it for readers who prefer reduced motion.
 */
function createLocalVideo(assetBasePath: string) {
  return function LocalVideo({
    src,
    poster,
    width,
    height,
    loop,
    muted,
    autoPlay,
    playsInline,
    preload,
    children,
    ...rest
  }: VideoHTMLAttributes<HTMLVideoElement>) {
    return (
      <LocalVideoPlayer
        {...ariaProps(rest as Record<string, unknown>)}
        src={prefixAssetPath(src, assetBasePath)}
        poster={prefixAssetPath(poster, assetBasePath)}
        width={width}
        height={height}
        loop={flag(loop)}
        muted={flag(muted)}
        autoPlay={flag(autoPlay)}
        playsInline={flag(playsInline)}
        preload={preload}
      >
        {children}
      </LocalVideoPlayer>
    );
  };
}

// `srcset` is a comma-separated list of "<url> <descriptor>" candidates; each
// URL gets the same base-path prefix as `src`. The sanitizer admits `srcSet`
// on `source`, so a candidate list can reach this component even though the
// corpus does not write one today.
function prefixSrcSet(srcSet: string | undefined, assetBasePath: string): string | undefined {
  if (srcSet === undefined) return undefined;
  return srcSet
    .split(",")
    .map((candidate) => {
      const [url, ...descriptor] = candidate.trim().split(/\s+/);
      return [prefixAssetPath(url, assetBasePath) ?? url, ...descriptor].join(" ");
    })
    .join(", ");
}

function createLocalSource(assetBasePath: string) {
  return function LocalSource({
    src,
    srcSet,
    sizes,
    media,
    type,
  }: SourceHTMLAttributes<HTMLSourceElement>) {
    return (
      <source
        src={prefixAssetPath(src, assetBasePath)}
        srcSet={prefixSrcSet(srcSet, assetBasePath)}
        sizes={sizes}
        media={media}
        type={type}
      />
    );
  };
}

function createLocalTrack(assetBasePath: string) {
  return function LocalTrack({
    src,
    srcLang,
    kind,
    label,
    default: isDefault,
  }: TrackHTMLAttributes<HTMLTrackElement>) {
    return (
      <track
        src={prefixAssetPath(src, assetBasePath)}
        srcLang={srcLang}
        kind={kind}
        label={label}
        default={flag(isDefault)}
      />
    );
  };
}

// The code block `pre`, naming each block's unnamed scroll region; numbered per `getMDXComponents` call, one per page.
function createCodeBlock() {
  let count = 0;
  return function CodeBlockPre({ children, ...props }: ComponentProps<typeof CodeBlock>) {
    count += 1;
    const label =
      typeof props.title === "string" && props.title
        ? `Code block ${count}: ${props.title}`
        : `Code block ${count}`;
    return (
      <CodeBlock {...props} viewportProps={{ ...props.viewportProps, "aria-label": label }}>
        <Pre>{children}</Pre>
      </CodeBlock>
    );
  };
}

export interface MdxComponentOptions {
  /** Base path the site is served under (`""` for the root); refer to `prefixAssetPath`. */
  assetBasePath?: string;
}

// Set to true to make heading text link to its section again, as in Fumadocs.
const HEADING_TEXT_LINKS = false;

function createHeadings(textLink: boolean): MDXComponents {
  const levels = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
  return Object.fromEntries(
    levels.map((level) => [
      level,
      (props: ComponentProps<"h1">) => <Heading as={level} textLink={textLink} {...props} />,
    ]),
  );
}

const headings = createHeadings(HEADING_TEXT_LINKS);

export function getMDXComponents(components?: MDXComponents, options: MdxComponentOptions = {}) {
  const assetBasePath = options.assetBasePath ?? "";
  // The docs page passes `a` as Fumadocs' relative-link resolver. Pull it out
  // and wrap it so external links get the new-tab + icon treatment while
  // internal links keep that resolver; set `a` last so the wrapper wins.
  const { a: providedLink, ...rest } = components ?? {};
  const InternalLink = (providedLink ?? defaultMdxComponents.a ?? "a") as ElementType;
  return {
    ...defaultMdxComponents,
    ...engineComponents,
    ...headings,
    table: ScrollTable,
    pre: createCodeBlock(),
    img: createLocalImg(assetBasePath),
    video: createLocalVideo(assetBasePath),
    source: createLocalSource(assetBasePath),
    track: createLocalTrack(assetBasePath),
    ...rest,
    a: createDocsLink(InternalLink),
  } satisfies MDXComponents;
}
