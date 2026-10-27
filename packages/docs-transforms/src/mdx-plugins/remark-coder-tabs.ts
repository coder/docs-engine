// Convert `<div class="tabs">` blocks into Fumadocs `Tabs`/`Tab` components.
// Handles nested tabs, splits bundled OS labels (e.g. `Linux/macOS`) into one
// tab per OS, and emits OS-only sets as `OSTab` and other sets as grouped `Tabs`.

import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { isHtml, type MdastNode } from "./mdast.js";
import {
  classicHeadingId,
  setClassicHeadingId,
  visitHeadings,
} from "./remark-classic-heading-ids.js";
import { safeHeadingId } from "./remark-safe-heading-ids.js";

// Leading whitespace is tolerated so the same pattern can both detect an opener
// and strip it from the node value.
const TABS_OPEN = /^\s*<div\s+class="tabs"\s*>/i;

function flattenText(node: MdastNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.children) return node.children.map(flattenText).join("");
  return "";
}

// Alt text of any images under the node, the fallback label for a heading with
// no text of its own.
function flattenAlt(node: MdastNode): string {
  if (node.type === "image") return typeof node.alt === "string" ? node.alt : "";
  if (node.children) return node.children.map(flattenAlt).join("");
  return "";
}

// Tab label for a delimiter heading. An image-only heading (`### ![icon](…)`)
// flattens to "", and fumadocs-ui's `Tab` throws on `value=""` at prerender —
// so fall back to the image alt text, then to a positional `Tab N`.
function tabLabel(heading: MdastNode, index: number): string {
  return flattenText(heading).trim() || flattenAlt(heading).trim() || `Tab ${index + 1}`;
}

// Canonical OS names keyed by their lowercased spellings.
const OS_CANONICAL: Record<string, string> = {
  linux: "Linux",
  macos: "macOS",
  mac: "macOS",
  "mac os": "macOS",
  "mac os x": "macOS",
  osx: "macOS",
  "os x": "macOS",
  darwin: "macOS",
  windows: "Windows",
  win: "Windows",
};

export function canonicalOS(token: string): string | null {
  return OS_CANONICAL[token.trim().toLowerCase()] ?? null;
}

// Canonical OS names if a label is only OS names joined by `/`, `,`, `&`, or `and`; else null.
export function splitOSLabel(label: string): string[] | null {
  const tokens = label
    .split(/\/|,|&|\band\b/i)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;

  const canonical: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const os = canonicalOS(token);
    if (!os) return null;
    if (!seen.has(os)) {
      seen.add(os);
      canonical.push(os);
    }
  }
  return canonical;
}

// Build the `items={[...]}` attribute backed by an estree ArrayExpression.
function itemsAttribute(labels: string[]) {
  const raws = labels.map((label) => JSON.stringify(label));
  return {
    type: "mdxJsxAttribute",
    name: "items",
    value: {
      type: "mdxJsxAttributeValueExpression",
      value: `[${raws.join(", ")}]`,
      data: {
        estree: {
          type: "Program",
          sourceType: "module",
          body: [
            {
              type: "ExpressionStatement",
              expression: {
                type: "ArrayExpression",
                elements: labels.map((label, i) => ({
                  type: "Literal",
                  value: label,
                  raw: raws[i],
                })),
              },
            },
          ],
        },
      },
    },
  };
}

function stringAttribute(name: string, value: string) {
  return { type: "mdxJsxAttribute", name, value };
}

// A boolean JSX attribute backed by an estree `true` literal.
function trueAttribute(name: string) {
  return {
    type: "mdxJsxAttribute",
    name,
    value: {
      type: "mdxJsxAttributeValueExpression",
      value: "true",
      data: {
        estree: {
          type: "Program",
          sourceType: "module",
          body: [
            {
              type: "ExpressionStatement",
              expression: { type: "Literal", value: true, raw: "true" },
            },
          ],
        },
      },
    },
  };
}

// Stable slug identifier so tab sets that share a label set stay in sync.
// fumadocs-ui's Tabs uses the groupId verbatim as a localStorage key on the
// docs origin, and the labels come from the content repo — so the id is
// namespaced with a prefix no other consumer of that storage uses. Without it,
// a heading set collapsing to e.g. `theme` (next-themes) or `os` (OSTab's
// reserved group, see @coder/docs-ui os-tab.tsx) would clobber that key.
export function groupIdFor(labels: string[]): string {
  const slug = [...labels]
    .map((label) => label.toLowerCase().trim())
    .toSorted()
    .join("|")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `coder-docs-tab:${slug}`;
}

type TabDef = { label: string; id?: string; content: MdastNode[] };

// Give the ids in a copied tab's content an OS suffix, so none repeats on the page.
function suffixCopiedIds(nodes: MdastNode[], os: string, ids: Set<string>): void {
  const unique = (id: string) => {
    const base = `${id}-${os.toLowerCase()}`;
    let next = base;
    for (let n = 1; ids.has(next); n++) next = `${base}-${n}`;
    ids.add(next);
    return next;
  };
  const root: MdastNode = { type: "root", children: nodes };
  visitHeadings(root, (heading) => {
    const id = classicHeadingId(heading);
    if (id) setClassicHeadingId(heading, unique(id));
  });
  const visitTabs = (node: MdastNode) => {
    if (node.type === "mdxJsxFlowElement" && node.name === "Tab") {
      for (const attribute of (node.attributes ?? []) as MdastNode[]) {
        if (attribute.name === "id" && typeof attribute.value === "string") {
          attribute.value = unique(attribute.value);
        }
      }
    }
    node.children?.forEach(visitTabs);
  };
  visitTabs(root);
}

// The label heading becomes a tab, not a heading, so the tab's own headings move up a level.
function raiseHeadings(nodes: MdastNode[], tabDepth: number): void {
  for (const node of nodes) {
    if (node.type === "heading" && node.depth !== undefined && node.depth > tabDepth) {
      node.depth = Math.max(2, node.depth - 1);
    }
    if (node.children) raiseHeadings(node.children, tabDepth);
  }
}

// Expand any bundled OS label into one tab per OS, cloning duplicated content.
function expandOSTabs(tabs: TabDef[], ids: Set<string>): TabDef[] {
  const out: TabDef[] = [];
  for (const tab of tabs) {
    const parts = splitOSLabel(tab.label);
    if (parts && parts.length > 1) {
      parts.forEach((os, index) => {
        if (index === 0) {
          out.push({ ...tab, label: os });
          return;
        }
        const content = structuredClone(tab.content) as MdastNode[];
        suffixCopiedIds(content, os, ids);
        out.push({ label: os, content });
      });
    } else {
      // Solo OS aliases still emit under their canonical name; `parts` is null for non-OS labels.
      out.push({ ...tab, label: parts?.[0] ?? tab.label });
    }
  }
  return out;
}

type Built = { node: MdastNode; pre: MdastNode[]; endIndex: number; after: string };

function buildTabs(children: MdastNode[], openIndex: number, ids: Set<string>): Built | null {
  const openNode = children[openIndex];
  if (!isHtml(openNode)) return null;

  // A delimiter can share its raw-HTML node with real content when no blank line
  // separates them (remark groups contiguous raw-HTML lines into one `html`
  // node). Split the open and close nodes at the tag boundary and re-inject the
  // residual, so e.g. `<table>...</table>\n</div>` keeps the table instead of
  // dropping it with the delimiter. Re-injected nodes carry no `position`, since
  // they are a slice of an existing node rather than a parsed range.
  const openResidual = openNode.value.replace(TABS_OPEN, "");

  const between: MdastNode[] = [];
  let endIndex: number;
  let after: string;

  const openSplit = splitAtClosingDiv(openResidual, 1);
  if (openSplit.closed) {
    // The opener node also holds the balancing `</div>`, so the block is entirely
    // within this node. Resolving it here keeps the search below from binding to
    // a later, unrelated `</div>` and swallowing the content in between.
    if (openSplit.before.trim()) between.push({ type: "html", value: openSplit.before });
    endIndex = openIndex;
    after = openSplit.after;
  } else {
    if (openResidual.trim()) between.push({ type: "html", value: openResidual });

    // Balance nested `<div>`s to find the raw-HTML node holding the matching
    // `</div>`, tracking the depth entering that node so it can be split precisely.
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
    if (closeIndex === -1 || !closeNode) return null;

    const closeSplit = splitAtClosingDiv(closeNode.value, depthBeforeClose);
    between.push(...children.slice(openIndex + 1, closeIndex));
    if (closeSplit.before.trim()) between.push({ type: "html", value: closeSplit.before });
    endIndex = closeIndex;
    after = closeSplit.after;
  }

  // Convert nested tab blocks before splitting so inner headings do not leak into the outer split.
  const inner = transformList(between, ids);

  // The first heading sets the tab-delimiter depth; each heading at that depth starts a new tab.
  let tabDepth: number | null = null;
  const pre: MdastNode[] = [];
  const tabs: TabDef[] = [];
  let current: TabDef | null = null;

  for (const node of inner) {
    if (node.type === "heading" && (tabDepth === null || node.depth === tabDepth)) {
      if (tabDepth === null) tabDepth = node.depth ?? null;
      current = { label: tabLabel(node, tabs.length), id: classicHeadingId(node), content: [] };
      tabs.push(current);
    } else if (current) {
      current.content.push(node);
    } else {
      pre.push(node);
    }
  }

  if (tabs.length === 0 || tabDepth === null) return null;
  for (const tab of tabs) raiseHeadings(tab.content, tabDepth);

  const expanded = expandOSTabs(tabs, ids);
  const labels = expanded.map((tab) => tab.label);
  const isOSSet = labels.every((label) => canonicalOS(label) !== null);

  const attributes: MdastNode[] = [itemsAttribute(labels) as unknown as MdastNode];
  if (!isOSSet) {
    attributes.push(stringAttribute("groupId", groupIdFor(labels)) as unknown as MdastNode);
    attributes.push(trueAttribute("persist") as unknown as MdastNode);
  }

  const node: MdastNode = {
    type: "mdxJsxFlowElement",
    name: isOSSet ? "OSTab" : "Tabs",
    attributes,
    children: expanded.map((tab) => ({
      type: "mdxJsxFlowElement",
      name: "Tab",
      // The heading's id moves to the panel, so links to it still land.
      attributes: [
        stringAttribute("value", tab.label),
        ...(tab.id ? [stringAttribute("id", safeHeadingId(tab.id))] : []),
      ],
      children: tab.content,
    })),
  };

  return { node, pre, endIndex, after };
}

// Convert every `<div class="tabs">` block in a sibling list, recursing into child lists first.
function transformList(nodes: MdastNode[], ids: Set<string>): MdastNode[] {
  for (const node of nodes) {
    if (node.children) node.children = transformList(node.children, ids);
  }

  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node) && TABS_OPEN.test(node.value)) {
      const built = buildTabs(nodes, i, ids);
      if (built) {
        out.push(...built.pre, built.node);
        // Trailing residual is emitted as-is; a tabs opener inside it is not
        // re-scanned, since a block there would span the following siblings.
        if (built.after.trim()) out.push({ type: "html", value: built.after });
        i = built.endIndex;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

export function remarkCoderTabs() {
  return (tree: MdastNode): void => {
    const ids = new Set<string>();
    visitHeadings(tree, (heading) => {
      const id = classicHeadingId(heading);
      if (id) ids.add(id);
    });
    if (tree.children) tree.children = transformList(tree.children, ids);
  };
}
