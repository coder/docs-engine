// Build-time validation of the conditional-content markers:
//
//   <div data-cond="premium">...</div>     -> <Premium>…</Premium> / <PremiumNote>…</PremiumNote>
//   <div data-feature="<flag>">...</div>   -> <Experimental …>…</Experimental> / <ExperimentalNote …>…</ExperimentalNote>
//   <span data-var="access_url"></span>    -> <Var name="access_url" /> / its value
//
// `remarkConditionalContent` rewrites exactly the markers its exported grammar
// matches, and only where they sit in the mdast: a gate opener must begin its
// own raw html block and its closer must be a later html SIBLING in the same
// list; a var span must be its own inline html node. Anything close-but-not-
// matching is not rewritten, and the theme's `[data-cond],[data-feature]` rule
// then hides it: safe, but silent. So the sync validates the raw corpus and
// reports a defect the author can act on, instead of letting a page lose a
// section in the dark.
//
// The validator answers "would the pipeline rewrite this?" by parsing the page
// into the same mdast the plugin walks and asking the plugin's own predicates —
// its exported grammar patterns and `gateTermination` — so the two cannot
// drift: not on what a marker is, not on which `</div>` counts (both go through
// the shared tokenizer in ./mdx-plugins/html-delimiters), and not on WHERE a
// closer must sit. A `</div>` indented into a list item is not a sibling and
// does not close the gate; an inline `<div>` inside a paragraph does not open
// one. A flat text scan cannot express either property, which is why this is
// not one.
//
// What is never a defect: prose that mentions the syntax (`Set data-cond= to
// the tier.`) is a text node and is never visited; a marker inside a code
// fence, an indented code block, or inline code is a `code`/`inlineCode` node,
// likewise never visited; a marker attribute inside a raw html node but outside
// any tag (a line of prose the block absorbed) is not markup the pipeline
// would have rewritten, so nothing is silently hidden. Frontmatter is the
// caller's to blank (the sync does, line count preserved) so YAML that names a
// tag is not read as markup.

import { fromMarkdown } from "mdast-util-from-markdown";
import { scanTags } from "./mdx-plugins/html-delimiters.js";
import { isHtml, type MdastNode } from "./mdx-plugins/mdast.js";
import {
  GATE_OPEN,
  gateTermination,
  VAR_CLOSE,
  VAR_OPEN,
  VAR_SELF_CLOSED,
} from "./mdx-plugins/remark-conditional-content.js";

/** A conditional-content marker that will not survive the compile step. */
export interface ConditionalMarkerDefect {
  /** 1-based line in the file the author edits. */
  line: number;
  /** The offending tag, trimmed for the report. */
  marker: string;
  /** Why it will not be rewritten, phrased as the fix. */
  reason: string;
}

/** Any use of a marker attribute inside one tag, however malformed. */
const MARKER_ATTRIBUTE = /data-(cond|feature|var)\s*=/gi;

// The exact single-tag shapes the grammar accepts, checked against one tag's
// text. `GATE_OPEN` additionally requires the tag to begin its html node, and
// the var patterns require the tag to BE its node; those are position checks
// made against the node below, after the shape check here.
const GATE_TAG = /^<div\s+data-(cond|feature)="([\w][\w.-]*)"\s*>$/i;
const VAR_TAG = /^<span\s+data-var="([\w][\w.-]*)"\s*\/?>$/i;

// Distinct marker kinds (lowercased) named by attributes in one tag's text.
function markerKinds(tag: string): string[] {
  const kinds = new Set<string>();
  MARKER_ATTRIBUTE.lastIndex = 0;
  for (let m = MARKER_ATTRIBUTE.exec(tag); m !== null; m = MARKER_ATTRIBUTE.exec(tag)) {
    kinds.add((m[1] as string).toLowerCase());
  }
  return [...kinds];
}

// 1-based source line of `offset` within an html node's value: the node's
// start line plus the newlines before the offset. The parser positions every
// node, so a reported line is the line the author edits.
function lineOf(node: MdastNode & { value: string }, offset: number): number {
  const position = node.position as { start?: { line?: number } } | undefined;
  let line = position?.start?.line ?? 1;
  for (let i = 0; i < offset && i < node.value.length; i++) {
    if (node.value[i] === "\n") line++;
  }
  return line;
}

type Report = (offset: number, marker: string, reason: string) => void;

// A well-formed var tag is rewritten only when it IS its inline html node (the
// self-closing form) or is one followed by a sibling `</span>` node: that is
// what `transformInline` matches.
function checkVar(
  siblings: MdastNode[],
  index: number,
  node: MdastNode & { value: string },
  tag: { index: number; text: string },
  report: Report,
): void {
  if (!VAR_TAG.test(tag.text)) {
    report(
      tag.index,
      tag.text,
      'a deployment value must be written exactly as <span data-var="name"></span> (or self-closing), with no other attributes',
    );
    return;
  }
  if (VAR_SELF_CLOSED.test(node.value)) return;
  if (VAR_OPEN.test(node.value)) {
    const next = siblings[index + 1];
    if (isHtml(next) && VAR_CLOSE.test(next.value)) return;
    report(
      tag.index,
      tag.text,
      "a deployment value span must be empty; content between the tags is left as written and the value is not injected",
    );
    return;
  }
  // The tag is inside a larger raw html node — a block of HTML that absorbed
  // it, or a line of prose inside such a block — where the rewrite never looks
  // for var markers.
  report(
    tag.index,
    tag.text,
    "a deployment value span must sit inline in Markdown prose, not inside a raw HTML block; there it is left as written and the value is not injected",
  );
}

// A well-formed gate tag is rewritten only when it begins its html node (the
// `GATE_OPEN` position) and the plugin's own walk finds its close among the
// following html siblings.
function checkGate(
  siblings: MdastNode[],
  index: number,
  node: MdastNode & { value: string },
  tag: { index: number; text: string },
  kind: string,
  report: Report,
): void {
  const gate = GATE_TAG.exec(tag.text);
  if (!gate) {
    report(
      tag.index,
      tag.text,
      `a gate must be written exactly as <div data-${kind}="value"> with no other attributes`,
    );
    return;
  }
  if (gate[1]?.toLowerCase() === "cond" && gate[2]?.toLowerCase() !== "premium") {
    report(
      tag.index,
      tag.text,
      'data-cond accepts only "premium"; a block that applies to every deployment needs no marker',
    );
    return;
  }
  if (node.value.slice(0, tag.index).trim() !== "") {
    // `GATE_OPEN` anchors at the start of the node: a gate tag that follows
    // other markup in the same raw html block (no blank line between them) is
    // content to the rewrite, and the theme then hides it from every reader.
    report(
      tag.index,
      tag.text,
      "a gate opener must begin its own HTML block: put a blank line between the preceding markup and the <div>",
    );
    return;
  }
  const termination = gateTermination(siblings, index);
  // `closed` is rewritten. `swallows` is rewritten too — the gate consumes the
  // rest of its parent because malformed markup inside it poisoned the depth
  // count; that markup is the defect, and the sync's structural scan
  // (`scanHtmlContent`) reports it under its own group.
  if (termination === "closed" || termination === "swallows") return;
  report(
    tag.index,
    tag.text,
    "the gate is never closed by a matching </div> at the same level (a </div> indented into a list item or paragraph does not close it)",
  );
}

// Check every marker-bearing tag in one raw html node, in the context of its
// sibling list (the rewrite's unit of work).
function checkHtmlNode(
  siblings: MdastNode[],
  index: number,
  node: MdastNode & { value: string },
  defects: ConditionalMarkerDefect[],
): void {
  const report: Report = (offset, marker, reason) => {
    defects.push({ line: lineOf(node, offset), marker: marker.trim(), reason });
  };
  // Only tags the tokenizer recognizes are candidates: a marker attribute in
  // the node's text but outside any tag (prose the HTML block absorbed, or text
  // after a construct the scan bailed on) is not markup the pipeline would have
  // rewritten, so it is not a defect.
  for (const scanned of scanTags(node.value).tags) {
    const text = node.value.slice(scanned.index, scanned.end);
    const kinds = markerKinds(text);
    if (kinds.length === 0) continue;
    const tag = { index: scanned.index, text };
    if (kinds.length > 1) {
      report(
        tag.index,
        text,
        `a tag may carry one marker attribute, not ${kinds.map((k) => `data-${k}`).join(" and ")}; the rewrite does not match a tag with more than one`,
      );
      continue;
    }
    const kind = kinds[0] as string;
    if (kind === "var") checkVar(siblings, index, node, tag, report);
    else checkGate(siblings, index, node, tag, kind, report);
  }
}

// Visit every sibling list, children first — the same traversal shape as the
// plugin's `transformList`, so a gate inside a list item is judged against the
// list item's children, exactly where the rewrite would look for its close.
function walk(nodes: MdastNode[], defects: ConditionalMarkerDefect[]): void {
  for (const node of nodes) {
    if (node.children) walk(node.children, defects);
  }
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (isHtml(node)) checkHtmlNode(nodes, i, node, defects);
  }
}

/**
 * Find conditional-content markers the compile step will not rewrite.
 *
 * The corpus is public-contributor Markdown, so a marker is easy to get subtly
 * wrong (single quotes, an extra attribute, an unterminated div, a closer
 * indented into a list, a tier that does not exist). Every one of those
 * failures is invisible at runtime: the block is hidden for every reader
 * instead of gated. Returning them lets the sync fail the build with a file
 * and line, the same way it treats a dead link.
 *
 * Parses `content` (CommonMark; the GFM extensions the pipeline adds do not
 * change how raw HTML is tokenized into html nodes) and judges each marker
 * with the plugin's own grammar and termination walk, so a reported defect is
 * a marker the pipeline really would have left un-rewritten. Markers inside
 * code and prose that merely mentions the syntax are never defects.
 */
export function findConditionalMarkerDefects(content: string): ConditionalMarkerDefect[] {
  const tree = fromMarkdown(content) as unknown as MdastNode;
  const defects: ConditionalMarkerDefect[] = [];
  if (tree.children) walk(tree.children, defects);
  return defects;
}

/**
 * Every `data-feature` opener in the page that begins its own raw HTML node —
 * the same `GATE_OPEN` position `checkGate` requires, so a tag buried after
 * other markup in the same node (never turned into a gate by the rewrite) is
 * not counted — with its 1-based line, in document order, deduplicated per
 * flag and line. Markers in code are never visited (they are
 * `code`/`inlineCode` nodes), matching the defect scan.
 */
export function findFeatureFlags(content: string): { flag: string; line: number }[] {
  const tree = fromMarkdown(content) as unknown as MdastNode;
  const flags: { flag: string; line: number }[] = [];
  const seen = new Set<string>();
  const visit = (nodes: MdastNode[]): void => {
    for (const node of nodes) {
      if (node.children) visit(node.children);
      if (!isHtml(node)) continue;
      for (const scanned of scanTags(node.value).tags) {
        const text = node.value.slice(scanned.index, scanned.end);
        const gate = GATE_TAG.exec(text);
        if (!gate || (gate[1] as string).toLowerCase() !== "feature") continue;
        // Mirrors checkGate's own position check: a gate only opens when its
        // tag begins the node, so a tag glued after other markup (no blank
        // line separating them) never becomes a gate and is not one of the
        // page's flags.
        if (node.value.slice(0, scanned.index).trim() !== "") continue;
        const flag = gate[2] as string;
        const line = lineOf(node, scanned.index);
        const key = `${flag} ${line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        flags.push({ flag, line });
      }
    }
  };
  if (tree.children) visit(tree.children);
  return flags;
}
