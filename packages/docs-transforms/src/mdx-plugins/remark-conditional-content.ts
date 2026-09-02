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
// sync's `findConditionalMarkerDefects` fails the build so the author hears
// about it instead of losing the section silently.
//
// Gating decides what is DISPLAYED; it is not an authorization boundary. Gated
// prose is compiled into the bundle every reader downloads, so never gate
// anything that must stay secret.
//
// The marker grammar lives in ../conditional-markers so the rewrite and the
// build-time validation cannot disagree about what counts as a marker.
// Delimiter handling reuses the shared `<div>` split helpers so content that
// shares a raw-HTML node with a delimiter is re-injected, never dropped.

import { GATE_OPEN, VAR_CLOSE, VAR_OPEN, VAR_SELF_CLOSED } from "../conditional-markers.js";
import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { isHtml, type MdastNode } from "./mdast.js";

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

type Built = { node: MdastNode; endIndex: number; after: string };

// Collect a gate block: mirror of the tabs plugin's buildTabs, sharing its
// delimiter-splitting so residual content in the opener/closer nodes survives.
// FAIL CLOSED: every `return null` below leaves the marker un-rewritten, so the
// sanitizer keeps the `data-cond`/`data-feature` attribute and the theme CSS
// hides the content (rehype-raw nests every following sibling inside the
// unclosed div, so the rule covers them all). The shared split machinery
// ignores `</div>` text inside HTML comments, quoted attribute values, and
// raw-text element content (`<style>`, `<script>`, …), so a phantom close can
// neither end the gate early nor leak its remainder as ungated siblings.
//
// Malformed or unterminated markup inside the block (`divDelta` = Infinity)
// poisons the depth count, and the gate then swallows every remaining sibling
// instead of returning null. Keeping the marker is NOT safe there: rehype-raw
// (hast-util-raw) drops an unterminated tag at the raw-node boundary and keeps
// parsing, so a later real `</div>` would CLOSE the kept marker div and
// everything after it would render outside the CSS backstop — verified against
// the real compile chain. Consuming to the end of the sibling list matches the
// HTML spec's view of the source (an unclosed `<div>` contains the rest of its
// parent): it can over-hide trailing public content, never leak gated content.
function buildGate(children: MdastNode[], openIndex: number): Built | null {
  const openNode = children[openIndex];
  if (!isHtml(openNode)) return null;
  const open = GATE_OPEN.exec(openNode.value);
  if (!open) return null;
  const [, kind, value] = open as unknown as [string, string, string];

  const openResidual = openNode.value.replace(GATE_OPEN, "");
  const between: MdastNode[] = [];
  let endIndex: number;
  let after: string;

  const openSplit = splitAtClosingDiv(openResidual, 1);
  if (openSplit.closed) {
    if (openSplit.before.trim()) between.push({ type: "html", value: openSplit.before });
    endIndex = openIndex;
    after = openSplit.after;
  } else {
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
      if (Number.isFinite(depth)) return null;
      between.push(...children.slice(openIndex + 1));
      return {
        node: gateNode(kind, value, transformList(between)),
        endIndex: children.length - 1,
        after: "",
      };
    }
    const closeSplit = splitAtClosingDiv(closeNode.value, depthBeforeClose);
    between.push(...children.slice(openIndex + 1, closeIndex));
    if (closeSplit.before.trim()) between.push({ type: "html", value: closeSplit.before });
    endIndex = closeIndex;
    after = closeSplit.after;
  }

  return { node: gateNode(kind, value, transformList(between)), endIndex, after };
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
