// Rewrite the conditional-content authoring markers (decision: DOCS-768) into
// gate components:
//
//   <div data-cond="premium">...</div>     -> <Gate cond="premium">...</Gate>
//   <div data-feature="<flag>">...</div>   -> <Gate feature="<flag>">...</Gate>
//   <span data-var="access_url"></span>    -> <Var name="access_url" />
//
// The markers are plain HTML, so they are valid in today's `.md` corpus and
// render harmlessly on GitHub. The Gate/Var components (in @coder/docs-ui) read
// the deployment's DocsRenderContext and FAIL CLOSED: gated content renders
// only when the context grants it (DOCS-774). A marker this plugin does not
// rewrite (malformed nesting, a renderer predating this plugin) is hidden by
// the theme's `[data-cond],[data-feature]` rule as belt and braces, and the
// sync's `findConditionalMarkerDefects` (../conditional-markers) fails the
// build so the author hears about it instead of losing the section silently.
//
// Gating decides what is DISPLAYED; it is not an authorization boundary. Gated
// prose is compiled into the bundle every reader downloads, so never gate
// anything that must stay secret.
//
// The marker grammar is defined once, here, and exported: the validator
// imports these exact patterns and the `gateTermination` walk below, so the
// rewrite and the build-time validation cannot disagree about what counts as
// a marker or whether a gate is closed. Delimiter handling reuses the shared
// `<div>` tokenizer (./html-delimiters) so content that shares a raw-HTML node
// with a delimiter is re-injected, never dropped.

import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { isHtml, type MdastNode } from "./mdast.js";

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

function stringAttribute(name: string, value: string): MdastNode {
  return { type: "mdxJsxAttribute", name, value } as unknown as MdastNode;
}

function gateNode(kind: string, value: string, children: MdastNode[]): MdastNode {
  return {
    type: "mdxJsxFlowElement",
    name: "Gate",
    attributes: [stringAttribute(kind.toLowerCase() === "feature" ? "feature" : "cond", value)],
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
 *   (or inside the opener node itself); the block is rewritten into a `Gate`.
 * - `unclosed`: no balancing close, finite depth. The marker is left
 *   un-rewritten and the theme's fail-closed rule hides the block from every
 *   reader — the silent failure the validator reports.
 * - `swallows`: malformed or unterminated markup poisoned the depth; the gate
 *   is rewritten and consumes every remaining sibling (see `findGateClose`).
 */
export type GateTermination = "closed" | "unclosed" | "swallows";

type GateClose =
  | { kind: "closed"; between: MdastNode[]; endIndex: number; after: string }
  | { kind: "swallows"; between: MdastNode[] }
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
    return { kind: "closed", between, endIndex: openIndex, after: openSplit.after };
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
    return { kind: "swallows", between };
  }
  const closeSplit = splitAtClosingDiv(closeNode.value, depthBeforeClose);
  between.push(...children.slice(openIndex + 1, closeIndex));
  if (closeSplit.before.trim()) between.push({ type: "html", value: closeSplit.before });
  return { kind: "closed", between, endIndex: closeIndex, after: closeSplit.after };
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

type Built = { node: MdastNode; endIndex: number; after: string };

// Collect a gate block: mirror of the tabs plugin's buildTabs, sharing its
// delimiter-splitting so residual content in the opener/closer nodes survives.
// Every `return null` leaves the marker un-rewritten (fail closed, see
// `findGateClose`).
function buildGate(children: MdastNode[], openIndex: number): Built | null {
  const openNode = children[openIndex];
  if (!isHtml(openNode)) return null;
  const open = GATE_OPEN.exec(openNode.value);
  if (!open) return null;
  const [, kind, value] = open as unknown as [string, string, string];

  const close = findGateClose(children, openIndex);
  if (!close || close.kind === "unclosed") return null;
  if (close.kind === "swallows") {
    return {
      node: gateNode(kind, value, transformList(close.between)),
      endIndex: children.length - 1,
      after: "",
    };
  }
  return {
    node: gateNode(kind, value, transformList(close.between)),
    endIndex: close.endIndex,
    after: close.after,
  };
}

// Replace var span markers within one inline child list. Only the empty forms
// are rewritten; a span with content between its tags is not a var marker.
function transformInline(nodes: MdastNode[]): MdastNode[] {
  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node)) {
      const selfClosed = VAR_SELF_CLOSED.exec(node.value);
      if (selfClosed?.[1]) {
        out.push(varNode(selfClosed[1]));
        continue;
      }
      const open = VAR_OPEN.exec(node.value);
      const next = nodes[i + 1];
      if (open?.[1] && isHtml(next) && VAR_CLOSE.test(next.value)) {
        out.push(varNode(open[1]));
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
function transformList(nodes: MdastNode[]): MdastNode[] {
  for (const node of nodes) {
    if (node.children) node.children = transformList(node.children);
  }

  const inlined = transformInline(nodes);

  const out: MdastNode[] = [];
  for (let i = 0; i < inlined.length; i++) {
    const node = inlined[i] as MdastNode;
    if (isHtml(node) && GATE_OPEN.test(node.value)) {
      const built = buildGate(inlined, i);
      if (built) {
        out.push(built.node);
        if (built.after.trim()) out.push({ type: "html", value: built.after });
        i = built.endIndex;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

export function remarkConditionalContent() {
  return (tree: MdastNode): void => {
    if (tree.children) tree.children = transformList(tree.children);
  };
}
