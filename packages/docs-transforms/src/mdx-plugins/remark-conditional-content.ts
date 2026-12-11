// Rewrite the conditional-content authoring markers into annotation components:
//
//   <div data-cond="premium">...</div>     -> <Premium>…</Premium> (runtime) or
//                                             <PremiumNote>…</PremiumNote> / bare body (static)
//   <div data-feature="<flag>">...</div>   -> <Experimental flag displayName href>…</Experimental> (runtime) or
//                                             <ExperimentalNote …>…</ExperimentalNote> (static)
//   <span data-var="access_url"></span>    -> <Var name="access_url" /> (runtime) or its value (static)
//
// Premium content is public documentation of paid features: it always renders,
// wrapped in a Premium label and callout unless the license is premium. Only an
// experimental block is ever hidden, and only where a live deployment context
// says the flag is off (the runtime `Experimental` component). With a static
// context the resolution happens here at compile time and no runtime component
// is emitted; a static context's `features` is the literal "all", so a static
// compile labels every experimental block and deletes none. Nothing here ever
// strips content from a static export.
//
// Under a static PREMIUM context specifically, a swallowing gate's siblings are
// spliced back in as ordinary content, same as a closed one — a premium block
// always renders there too — so the "over-hide, never leak" property the
// termination walk's doc comment describes only holds for the runtime and
// static-oss pipelines; a static-premium compile has nothing left to hide.
//
// `data-cond` accepts exactly one value, `premium`: a block that applies to
// every deployment needs no marker at all. Any other value (including the
// historical `oss`) is left un-rewritten exactly like an unclosed gate, and
// the sync's validator reports it as a defect.
//
// The marker grammar is defined once, here, and exported: the validator
// imports these exact patterns and the `gateTermination` walk below, so the
// rewrite and the build-time validation cannot disagree about what counts as
// a marker or whether a gate is closed. Delimiter handling reuses the shared
// `<div>` tokenizer (./html-delimiters) so content that shares a raw-HTML node
// with a delimiter is re-injected, never dropped.

import type { StaticDocsRenderContext } from "@coder/docs-config";
import { fromMarkdown } from "mdast-util-from-markdown";
import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { twinHref } from "../processed-markdown.js";
import { isHtml, type MdastNode, positionedNodes, stripPositions } from "./mdast.js";
import { withBasePath } from "./remark-twin-base-path.js";
import {
  type ReplaceSource,
  type SourceFile,
  type SourceNode,
  ownReplaceSource,
} from "./source-edit.js";

/**
 * A gate opener: one marker attribute on a `div`, double-quoted token value,
 * at the start of a raw html node (leading whitespace tolerated so the same
 * pattern both detects the opener and strips it from the node value). A name
 * is restricted to a conservative token so an attribute cannot smuggle markup.
 */
export const GATE_OPEN = /^\s*<div\s+data-(cond|feature)="([\w][\w.-]*)"\s*>/i;

/**
 * Inline vars: remark parses `<span data-var="x"></span>` as two adjacent
 * inline html nodes and the self-closing form as one. Each pattern must match
 * the WHOLE node value: a span inside a larger raw html block is content, not
 * a marker.
 */
export const VAR_SELF_CLOSED = /^<span\s+data-var="([\w][\w.-]*)"\s*\/>$/i;
export const VAR_OPEN = /^<span\s+data-var="([\w][\w.-]*)"\s*>$/i;
export const VAR_CLOSE = /^<\/span>$/i;

/**
 * The two in-docs pages the engine's own annotation copy links to, as the
 * corpus routes them (no version prefix). Both are prefixed with the compile's
 * `linkPrefix` before they are emitted, because these links are injected after
 * the sync has already prefixed every corpus link and nothing downstream
 * rewrites a root-absolute href.
 */
export const LICENSING_PATH = "/admin/licensing";
export const FEATURE_STAGES_PATH = "/install/releases/feature-stages";

/** Copy used when a page sets no `premium_callout`, for one link prefix. */
export function defaultPremiumCallout(linkPrefix = ""): string {
  return `Premium feature. Requires a Coder Premium license. [Learn about licensing](${linkPrefix}${LICENSING_PATH})`;
}

/** The unprefixed default callout copy (a site served at the origin root). */
export const DEFAULT_PREMIUM_CALLOUT = defaultPremiumCallout();

/**
 * Reject a `linkPrefix` that is not a bare root-absolute path prefix, matching
 * the rules `@coder/docs-next`'s `normalizeBasePath` applies to the version
 * switcher's hrefs (this package cannot import that one — it sits below
 * docs-next in the dependency graph — so the rules are restated, not shared).
 * Unlike that function this one does not strip a trailing slash: a compile
 * option is written once in a `source.config.ts`, so a wrong value should fail
 * the build rather than be silently repaired.
 */
export function assertLinkPrefix(linkPrefix: string): string {
  if (linkPrefix === "") return linkPrefix;
  if (
    !linkPrefix.startsWith("/") ||
    linkPrefix.endsWith("/") ||
    linkPrefix.includes("//") ||
    linkPrefix.includes("?") ||
    linkPrefix.includes("#")
  ) {
    throw new Error(
      `linkPrefix must be empty or start with "/" with no trailing slash and no "//", "?", or "#" (got ${JSON.stringify(linkPrefix)})`,
    );
  }
  return linkPrefix;
}

export interface ConditionalContentOptions {
  /**
   * Compile against a fixed context (the public site, the offline export):
   * premium and experimental blocks resolve here and only presentational
   * components are emitted. Omit for the in-product build, whose context is
   * fetched in the browser.
   */
  context?: StaticDocsRenderContext;
  /**
   * Root-absolute prefix for the two links this plugin injects (the licensing
   * link in the premium callout and the feature-stages link on an experimental
   * block), so they resolve within the version being read. Empty (the default)
   * for a surface served at the site root; `"/v2.29"` for an archived version.
   */
  linkPrefix?: string;
  /** The `replaceSource` the page's Markdown twin is edited through; refer to `ownReplaceSource`. */
  replaceSource?: ReplaceSource;
  /** The base path the twin's links carry; empty (the default) for none. */
  basePath?: string;
  /** Whether the twin's page links end in a slash; refer to `twinHref`. Defaults to true. */
  trailingSlash?: boolean;
}

// What the sync wrote into the page's frontmatter for this plugin: fumadocs
// exposes it on the vfile as `file.data.frontmatter`.
interface PageFrontmatter {
  premium_callout?: unknown;
  experiments?: unknown;
}

function frontmatterOf(file: unknown): PageFrontmatter {
  const data = (file as { data?: { frontmatter?: unknown } } | undefined)?.data?.frontmatter;
  return data && typeof data === "object" ? (data as PageFrontmatter) : {};
}

/**
 * What one compile pass holds constant while it walks a page: the page's own
 * frontmatter, the static context (undefined for the runtime pipeline), and
 * the version prefix the injected links carry.
 */
interface CompileCtx {
  frontmatter: PageFrontmatter;
  context: StaticDocsRenderContext | undefined;
  linkPrefix: string;
  /** The page's file, whose Markdown twin the gate's source is rewritten in. */
  file: SourceFile | undefined;
  replaceSource: ReplaceSource;
  basePath: string;
  trailingSlash: boolean;
}

function calloutSource(ctx: CompileCtx): string {
  const custom =
    typeof ctx.frontmatter.premium_callout === "string"
      ? ctx.frontmatter.premium_callout.trim()
      : "";
  // `linkPrefix` applies to the default copy only: that copy is the engine's
  // own, injected here after the sync has prefixed every corpus link. A page's
  // `premium_callout` is author Markdown the sync passes through verbatim, so
  // rewriting links inside it belongs to the sync's link pass, not here.
  return custom !== "" ? custom : defaultPremiumCallout(ctx.linkPrefix);
}

// The callout as the twin carries it, with its links under the base path.
function twinCallout(ctx: CompileCtx): string {
  const source = calloutSource(ctx);
  return ctx.basePath === "" && ctx.trailingSlash
    ? source
    : withBasePath(
        source,
        fromMarkdown(source) as unknown as MdastNode,
        ctx.basePath,
        ctx.trailingSlash,
      );
}

function calloutChildren(ctx: CompileCtx): MdastNode[] {
  const children = (fromMarkdown(calloutSource(ctx)) as unknown as MdastNode).children ?? [];
  // Offsets into `source`, not the page, so they would misplace search records.
  for (const child of children) stripPositions(child);
  return children;
}

function displayNameOf(frontmatter: PageFrontmatter, flag: string): string {
  const names = frontmatter.experiments;
  if (names && typeof names === "object" && Object.hasOwn(names, flag)) {
    const name = (names as Record<string, unknown>)[flag];
    if (typeof name === "string" && name.trim() !== "") return name;
  }
  return flag;
}

function stringAttribute(name: string, value: string): MdastNode {
  return { type: "mdxJsxAttribute", name, value } as unknown as MdastNode;
}

function element(name: string, attributes: [string, string][], children: MdastNode[]): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name,
    attributes: attributes.map(([n, v]) => stringAttribute(n, v)),
    children,
  };
}

function varNode(name: string): MdastNode {
  return {
    type: "mdxJsxTextElement",
    name: "Var",
    attributes: [stringAttribute("name", name)],
    children: [],
  };
}

/**
 * How the gate opened by the html node at `openIndex` ends, per the walk
 * `buildGate` uses:
 *
 * - `closed`: a balancing `</div>` was found among the following html siblings
 *   (or inside the opener node itself); the block is rewritten into an
 *   annotation.
 * - `unclosed`: no balancing close, finite depth. The marker is left
 *   un-rewritten and the theme's fail-closed rule hides the block from every
 *   reader — the silent failure the validator reports.
 * - `swallows`: malformed or unterminated markup poisoned the depth; the gate
 *   is rewritten and consumes every remaining sibling (see `findGateClose`).
 */
export type GateTermination = "closed" | "unclosed" | "swallows";

type GateClose =
  | {
      kind: "closed";
      between: MdastNode[];
      endIndex: number;
      after: string;
      /** What the opener node holds past the marker, and what the closer node holds before its `</div>`. */
      openText: string;
      closeText: string;
    }
  | { kind: "swallows"; between: MdastNode[]; openText: string }
  | { kind: "unclosed" };

// Find where the gate opened at `openIndex` ends: the single source of truth
// for "is this gate terminated?", shared by the rewrite (`buildGate`) and the
// validator (`gateTermination`). Only html siblings in THIS list count — a
// `</div>` nested inside a list item or paragraph is not a sibling and does not
// close the block, and an inline `<div>` inside a paragraph does not open one.
// Returns null when the node is not a gate opener.
//
// FAIL CLOSED: an `unclosed` result leaves the marker un-rewritten, so the
// sanitizer keeps the `data-cond`/`data-feature` attribute and the theme CSS
// hides the content (rehype-raw nests every following sibling inside the
// unclosed div, so the rule covers them all). The shared tokenizer ignores
// `</div>` text inside HTML comments, quoted attribute values, and raw-text
// element content (`<style>`, `<script>`, …), so a phantom close can neither
// end the gate early nor leak its remainder as ungated siblings.
//
// Malformed or unterminated markup inside the block (`divDelta` = Infinity)
// poisons the depth count, and the gate then swallows every remaining sibling
// instead of staying un-rewritten. Keeping the marker is NOT safe there:
// rehype-raw (hast-util-raw) drops an unterminated tag at the raw-node boundary
// and keeps parsing, so a later real `</div>` would CLOSE the kept marker div
// and everything after it would render outside the CSS backstop — verified
// against the real compile chain. Consuming to the end of the sibling list
// matches the HTML spec's view of the source (an unclosed `<div>` contains the
// rest of its parent): it can over-hide trailing public content, never leak
// gated content.
function findGateClose(children: MdastNode[], openIndex: number): GateClose | null {
  const openNode = children[openIndex];
  if (!isHtml(openNode) || !GATE_OPEN.test(openNode.value)) return null;

  const openResidual = openNode.value.replace(GATE_OPEN, "");
  const between: MdastNode[] = [];

  const openSplit = splitAtClosingDiv(openResidual, 1);
  if (openSplit.closed) {
    // The opener node also holds the balancing `</div>`, so the block is
    // entirely within this node. Resolving it here keeps the search below from
    // binding to a later, unrelated `</div>` and swallowing the content between.
    if (openSplit.before.trim()) between.push({ type: "html", value: openSplit.before });
    return {
      kind: "closed",
      between,
      endIndex: openIndex,
      after: openSplit.after,
      openText: openSplit.before,
      closeText: "",
    };
  }

  if (openResidual.trim()) between.push({ type: "html", value: openResidual });
  let depth = divDelta(openNode.value);
  let closeIndex = -1;
  let depthBeforeClose = depth;
  let closeNode: (MdastNode & { value: string }) | null = null;
  for (let j = openIndex + 1; j < children.length; j++) {
    const node = children[j];
    if (isHtml(node)) {
      const before = depth;
      depth += divDelta(node.value);
      if (depth <= 0) {
        closeIndex = j;
        depthBeforeClose = before;
        closeNode = node;
        break;
      }
    }
  }
  if (closeIndex === -1 || !closeNode) {
    // No balancing close. A well-formed but unclosed block (finite depth)
    // keeps the marker: rehype-raw nests all following siblings inside the
    // unclosed div and the CSS backstop hides them. A poisoned depth means
    // malformed markup somewhere in the block — there the marker cannot be
    // trusted downstream (see the doc comment above), so the gate swallows
    // every remaining sibling instead.
    if (Number.isFinite(depth)) return { kind: "unclosed" };
    between.push(...children.slice(openIndex + 1));
    return { kind: "swallows", between, openText: openResidual };
  }
  const closeSplit = splitAtClosingDiv(closeNode.value, depthBeforeClose);
  between.push(...children.slice(openIndex + 1, closeIndex));
  if (closeSplit.before.trim()) between.push({ type: "html", value: closeSplit.before });
  return {
    kind: "closed",
    between,
    endIndex: closeIndex,
    after: closeSplit.after,
    openText: openResidual,
    closeText: closeSplit.before,
  };
}

/**
 * Whether the gate opened by the html node at `openIndex` in a sibling list is
 * terminated, decided by the exact walk the rewrite uses (see `findGateClose`).
 * Null when that node is not a gate opener. The validator answers "would the
 * pipeline rewrite this gate?" through this, never through a text scan of its
 * own, so the two cannot drift on which gates are closed.
 */
export function gateTermination(children: MdastNode[], openIndex: number): GateTermination | null {
  return findGateClose(children, openIndex)?.kind ?? null;
}

// The nodes and twin tags that replace one gate block, given how the page is compiled.
// Both links the engine injects here — the feature-stages link on an
// experimental block and the licensing link in the default premium callout —
// carry `ctx.linkPrefix`, so a reader of an archived version stays in that
// version instead of being sent to the mainline page.
interface Annotation {
  wrap: (body: MdastNode[]) => MdastNode[];
  /** The tags around the block in the page's Markdown twin. */
  open: string;
  close: string;
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

function tagText(name: string, attributes: [string, string][] = []): string {
  const attrs = attributes.map(([n, v]) => ` ${n}="${escapeAttribute(v)}"`).join("");
  return `<${name}${attrs}>`;
}

function annotation(kind: string, value: string, ctx: CompileCtx): Annotation {
  if (kind.toLowerCase() === "feature") {
    const displayName = displayNameOf(ctx.frontmatter, value);
    const attributes: [string, string][] = [
      ["flag", value],
      ["displayName", displayName],
      ["href", `${ctx.linkPrefix}${FEATURE_STAGES_PATH}`],
    ];
    const twinAttributes = attributes.map(([n, v]) =>
      n === "href" ? [n, twinHref(ctx.basePath, v, ctx.trailingSlash)] : [n, v],
    ) as [string, string][];
    // A static context always has `features: "all"` (the type admits nothing
    // else), so a static compile never deletes an experimental block: it
    // renders labelled and the reader decides. Only the runtime component,
    // asking a live deployment, ever hides one.
    const name = ctx.context ? "ExperimentalNote" : "Experimental";
    return {
      wrap: (body) => [element(name, attributes, body)],
      open: `${tagText(name, twinAttributes)}\n`,
      close: `\n</${name}>`,
    };
  }
  const callout = () => element("PremiumCallout", [], calloutChildren(ctx));
  const calloutText = `<PremiumCallout>\n${twinCallout(ctx)}\n</PremiumCallout>\n\n`;
  if (!ctx.context) {
    return {
      wrap: (body) => [element("Premium", [], [callout(), ...body])],
      open: `<Premium>\n${calloutText}`,
      close: "\n</Premium>",
    };
  }
  if (ctx.context.license === "premium") return { wrap: (body) => body, open: "", close: "" };
  return {
    wrap: (body) => [element("PremiumNote", [], [callout(), ...body])],
    open: `<PremiumNote>\n${calloutText}`,
    close: "\n</PremiumNote>",
  };
}

// Twin and search records are sliced from the authored source, so the gate's
// raw marker nodes are replaced there: by the tags the page compiles to in the
// twin, and by the text around them in search, where tags are not content.
function hideFromSearch(ctx: CompileCtx, node: MdastNode): void {
  if (ctx.file) ctx.replaceSource(ctx.file, node as SourceNode, "", "search");
}

function rewriteSource(ctx: CompileCtx, node: MdastNode, twin: string, search: string): void {
  if (!ctx.file || node.position?.start?.offset === undefined) return;
  ctx.replaceSource(ctx.file, node as SourceNode, twin);
  ctx.replaceSource(ctx.file, node as SourceNode, search, "search");
}

type Built = { nodes: MdastNode[]; endIndex: number; after: string };

// Collect a gate block: mirror of the tabs plugin's buildTabs, sharing its
// delimiter-splitting so residual content in the opener/closer nodes survives.
// Every `return null` leaves the marker un-rewritten (fail closed, see
// `findGateClose`).
function buildGate(children: MdastNode[], openIndex: number, ctx: CompileCtx): Built | null {
  const openNode = children[openIndex];
  if (!isHtml(openNode)) return null;
  const open = GATE_OPEN.exec(openNode.value);
  if (!open) return null;
  const [, kind, value] = open as unknown as [string, string, string];
  // `data-cond` accepts only `premium` (see the header comment): any other
  // value is left un-rewritten exactly like an unclosed gate, and the
  // validator's `checkGate` independently reports it as a defect.
  if (kind.toLowerCase() === "cond" && value.toLowerCase() !== "premium") return null;

  const close = findGateClose(children, openIndex);
  if (!close || close.kind === "unclosed") return null;
  const tags = annotation(kind, value, ctx);
  // A runtime `Experimental` block is hidden unless its flag is on, so a
  // search record, a parent's included, must not carry its text.
  const hidden = kind.toLowerCase() === "feature" && !ctx.context;
  const nodes = tags.wrap(transformList(close.between, ctx));
  // After transformList: only a node's last edit counts, so a nested gate's must not win.
  if (hidden) {
    for (const node of positionedNodes(close.between)) hideFromSearch(ctx, node);
  }
  const openSearch = hidden ? "" : close.openText;
  if (close.kind === "swallows") {
    rewriteSource(ctx, openNode, tags.open + close.openText, openSearch);
    return { nodes, endIndex: children.length - 1, after: "" };
  }
  const closeNode = children[close.endIndex];
  if (closeNode === openNode) {
    rewriteSource(
      ctx,
      openNode,
      tags.open + close.openText + tags.close + close.after,
      openSearch + close.after,
    );
  } else {
    rewriteSource(ctx, openNode, tags.open + close.openText, openSearch);
    if (closeNode) {
      rewriteSource(
        ctx,
        closeNode,
        close.closeText + tags.close + close.after,
        (hidden ? "" : close.closeText) + close.after,
      );
    }
  }
  return { nodes, endIndex: close.endIndex, after: close.after };
}

// The nodes a resolved var span becomes: the runtime `Var` element without a
// context, its value (or nothing) with one.
function resolvedVarNodes(name: string, context: StaticDocsRenderContext | undefined): MdastNode[] {
  if (!context) return [varNode(name)];
  return Object.hasOwn(context.vars, name) ? [{ type: "text", value: context.vars[name] }] : [];
}

// Replace var span markers within one inline child list. Only the empty forms
// are rewritten; a span with content between its tags is not a var marker.
function transformInline(
  nodes: MdastNode[],
  context: StaticDocsRenderContext | undefined,
): MdastNode[] {
  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node)) {
      const selfClosed = VAR_SELF_CLOSED.exec(node.value);
      if (selfClosed?.[1]) {
        out.push(...resolvedVarNodes(selfClosed[1], context));
        continue;
      }
      const open = VAR_OPEN.exec(node.value);
      const next = nodes[i + 1];
      if (open?.[1] && isHtml(next) && VAR_CLOSE.test(next.value)) {
        out.push(...resolvedVarNodes(open[1], context));
        i++;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

// Convert every gate block and var marker in a sibling list, recursing into
// child lists first (the same shape as the tabs plugin's transformList).
function transformList(nodes: MdastNode[], ctx: CompileCtx): MdastNode[] {
  for (const node of nodes) {
    if (node.children) node.children = transformList(node.children, ctx);
  }

  const inlined = transformInline(nodes, ctx.context);

  const out: MdastNode[] = [];
  for (let i = 0; i < inlined.length; i++) {
    const node = inlined[i] as MdastNode;
    if (isHtml(node) && GATE_OPEN.test(node.value)) {
      const built = buildGate(inlined, i, ctx);
      if (built) {
        out.push(...built.nodes);
        if (built.after.trim()) out.push({ type: "html", value: built.after });
        i = built.endIndex;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

export function remarkConditionalContent(options: ConditionalContentOptions = {}) {
  const linkPrefix = assertLinkPrefix(options.linkPrefix ?? "");
  return (tree: MdastNode, file?: unknown): void => {
    const ctx: CompileCtx = {
      frontmatter: frontmatterOf(file),
      context: options.context,
      linkPrefix,
      file: file as SourceFile | undefined,
      replaceSource: options.replaceSource ?? ownReplaceSource,
      basePath: options.basePath ?? "",
      trailingSlash: options.trailingSlash ?? true,
    };
    if (tree.children) tree.children = transformList(tree.children, ctx);
  };
}
