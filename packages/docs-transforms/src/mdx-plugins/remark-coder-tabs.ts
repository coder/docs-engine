// Convert `<div class="tabs">` blocks into Fumadocs `Tabs`/`Tab` components.
// Handles nested tabs, splits bundled OS labels (e.g. `Linux/macOS`) into one
// tab per OS, and emits OS-only sets as `OSTab` and other sets as grouped `Tabs`.

import { isHtml, type MdastNode } from "./mdast.js";

// Leading whitespace is tolerated so the same pattern can both detect an opener
// and strip it from the node value.
const TABS_OPEN = /^\s*<div\s+class="tabs"\s*>/i;

// One `<div ...>` or `</div>` tag found by `scanDivTags`: its character range
// in the scanned value and whether it opens or closes a div.
type DivTag = { index: number; end: number; open: boolean };

// Elements whose content the HTML tokenizer emits as text, not markup (raw text
// and escapable raw text), so a literal `</div>` inside one never counts. The
// pipeline's parser (parse5 via rehype-raw) runs with `scriptingEnabled: false`,
// which still treats `noembed`/`noframes` content as raw text unconditionally —
// verified by direct parse5 probe. `noscript` is deliberately absent: with
// scripting off its content IS parsed as markup, so a `</div>` inside it really
// closes. `pre` is deliberately absent for the same reason. `plaintext` is
// special-cased in `scanDivTags` (raw text to EOF, no end tag exists).
const RAW_TEXT = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
]);

// The tags scanned out of one raw html node, plus whether the scan bailed on
// malformed or unterminated markup before reaching the end of the value.
type DivScan = { tags: DivTag[]; bailed: boolean };

// Tokenize a raw html node's text into the `<div>`/`</div>` tags that count
// toward nesting depth. HTML comments, bogus comments, quoted attribute
// values, and raw-text element content (`<style>`, `<script>`, …) are skipped,
// so a literal `</div>` inside any of them never counts — a phantom close
// would end a tabs (or Gate) block early and emit the rest of the block as
// ungated siblings. A tag, comment, or raw-text element left unterminated in
// this value marks the scan `bailed`: malformed input must fail CLOSED, and the
// callers translate `bailed` into "this block can never close" (see `divDelta`
// and `splitAtClosingDiv`) — a tabs marker is then left un-rewritten, and a
// gate swallows every remaining sibling (see `buildGate`). Anything weaker
// fails open: merely truncating the scan drops opens not yet emitted, and
// inflating depth by a fixed amount is outrun by a value holding more closes
// than the inflation — either way the block closes early at a later, unrelated
// `</div>`.
function scanDivTags(value: string): DivScan {
  const tags: DivTag[] = [];
  let i = 0;
  while (i < value.length) {
    const lt = value.indexOf("<", i);
    if (lt === -1) break;
    if (value.startsWith("<!--", lt)) {
      // `<!-->` and `<!--->` are complete (empty) comments per the spec; the
      // `indexOf` below would never terminate them.
      if (value.startsWith("<!-->", lt)) {
        i = lt + 5;
        continue;
      }
      if (value.startsWith("<!--->", lt)) {
        i = lt + 6;
        continue;
      }
      const end = value.indexOf("-->", lt + 4);
      if (end === -1) return { tags, bailed: true };
      i = end + 3;
      continue;
    }
    // `<?` and every `<!` form other than `<!--` (doctype, `<![CDATA[`, `<!x`)
    // open a bogus comment per the HTML spec, consumed through the first `>` —
    // a spec-compliant parser (parse5 in rehype-raw, browsers) swallows any
    // literal `</div>` inside one, so counting it here would be a phantom
    // close. `</` followed by anything but a tag name is the same construct
    // (and `</>` is dropped whole). CommonMark hands these to the plugin as
    // raw html blocks (types 3-5), so they must be skipped, not counted; with
    // no terminating `>` the scan ends, failing closed.
    const next = value[lt + 1];
    if (
      next === "!" ||
      next === "?" ||
      (next === "/" && !/^[a-zA-Z]$/.test(value[lt + 2] ?? ""))
    ) {
      const end = value.indexOf(">", lt + 2);
      if (end === -1) return { tags, bailed: true };
      i = end + 1;
      continue;
    }
    const name = /^\/?[a-zA-Z][a-zA-Z0-9-]*/.exec(value.slice(lt + 1))?.[0];
    if (!name) {
      i = lt + 1;
      continue;
    }
    // Advance to the tag's real `>`, honoring quoted attribute values on every
    // tag (an `alt="</div>"` on an <img> must not count either). Like the HTML
    // tokenizer, only enter a quoted state in attribute-value position — right
    // after `=`, whitespace allowed. A quote anywhere else (`class=it's`) is
    // ordinary unquoted-value text and the tag still ends at the next `>`.
    let j = lt + 1 + name.length;
    let quote: string | null = null;
    let expectValue = false;
    for (; j < value.length; j++) {
      const ch = value[j] ?? "";
      if (quote) {
        if (ch === quote) quote = null;
      } else if (expectValue) {
        if (ch === '"' || ch === "'") {
          quote = ch;
          expectValue = false;
        } else if (ch === ">") {
          break;
        } else if (!/\s/.test(ch)) {
          expectValue = false;
        }
      } else if (ch === "=") {
        expectValue = true;
      } else if (ch === ">") {
        break;
      }
    }
    if (j >= value.length) return { tags, bailed: true };
    const lower = name.toLowerCase();
    if (lower === "div") tags.push({ index: lt, end: j + 1, open: true });
    else if (lower === "/div") tags.push({ index: lt, end: j + 1, open: false });
    i = j + 1;
    // `<plaintext>` switches the tokenizer to raw text until EOF — no end tag
    // exists (`</plaintext>` is content), so the enclosing div can never close
    // again. parse5 agrees: it force-closes nothing and swallows the rest of
    // the document as text. Treat it like any unterminated construct.
    if (lower === "plaintext") return { tags, bailed: true };
    // Raw-text and escapable-raw-text elements: the tokenizer emits their
    // content as text, so a literal `</div>` inside one must never count. Only
    // the matching end tag (`</style` + whitespace, `/`, or `>`) leaves that
    // state; with none present the construct is unterminated and the scan ends
    // fail-closed like any other.
    if (RAW_TEXT.has(lower)) {
      const close = new RegExp(`</${lower}[\\s/>]`, "i").exec(value.slice(i));
      if (!close) return { tags, bailed: true };
      i += close.index;
    }
  }
  return { tags, bailed: false };
}

// Net `<div>` nesting change contributed by a raw html node's text. Malformed
// or unterminated markup returns `Infinity`: the poisoned depth can never
// return to zero no matter how many `</div>`s later nodes contribute, so the
// enclosing tabs/Gate block is never closed by a later, unrelated `</div>`.
// A finite inflation would not be enough — a following node holding more
// closes than the inflation covers would still close the block early.
export function divDelta(value: string): number {
  const scan = scanDivTags(value);
  if (scan.bailed) return Number.POSITIVE_INFINITY;
  let delta = 0;
  for (const tag of scan.tags) delta += tag.open ? 1 : -1;
  return delta;
}

// Split a raw-HTML node at the `</div>` that returns the running `<div>` depth
// to zero (given the depth entering this node). Content before that tag belongs
// to the tabs block; content after it is a sibling that follows the block. The
// `</div>` delimiter itself is dropped. `closed` reports whether the balancing
// tag was found in this value at all. A value holding malformed or unterminated
// markup never closes, even at a balancing tag scanned before the bad region —
// mirroring `divDelta`'s poisoned depth, so every caller agrees the block stays
// unclosed and the marker is left un-rewritten.
export function splitAtClosingDiv(
  value: string,
  enterDepth: number,
): { before: string; after: string; closed: boolean } {
  const scan = scanDivTags(value);
  if (!scan.bailed) {
    let depth = enterDepth;
    for (const tag of scan.tags) {
      depth += tag.open ? 1 : -1;
      if (depth <= 0) {
        return {
          before: value.slice(0, tag.index),
          after: value.slice(tag.end),
          closed: true,
        };
      }
    }
  }
  return { before: value, after: "", closed: false };
}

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
    .split(/\s*(?:\/|,|&|\band\b)\s*/i)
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
    .sort()
    .join("|")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `coder-docs-tab:${slug}`;
}

type TabDef = { label: string; content: MdastNode[] };

// Expand any bundled OS label into one tab per OS, cloning duplicated content.
function expandOSTabs(tabs: TabDef[]): TabDef[] {
  const out: TabDef[] = [];
  for (const tab of tabs) {
    const parts = splitOSLabel(tab.label);
    if (parts && parts.length > 1) {
      parts.forEach((os, index) => {
        out.push({
          label: os,
          content: index === 0 ? tab.content : (structuredClone(tab.content) as MdastNode[]),
        });
      });
    } else {
      // Solo OS aliases still emit under their canonical name; `parts` is null for non-OS labels.
      out.push({ label: parts?.[0] ?? tab.label, content: tab.content });
    }
  }
  return out;
}

type Built = { node: MdastNode; pre: MdastNode[]; endIndex: number; after: string };

function buildTabs(children: MdastNode[], openIndex: number): Built | null {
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
  const inner = transformList(between);

  // The first heading sets the tab-delimiter depth; each heading at that depth starts a new tab.
  let tabDepth: number | null = null;
  const pre: MdastNode[] = [];
  const tabs: TabDef[] = [];
  let current: TabDef | null = null;

  for (const node of inner) {
    if (node.type === "heading" && (tabDepth === null || node.depth === tabDepth)) {
      if (tabDepth === null) tabDepth = node.depth ?? null;
      current = { label: tabLabel(node, tabs.length), content: [] };
      tabs.push(current);
    } else if (current) {
      current.content.push(node);
    } else {
      pre.push(node);
    }
  }

  if (tabs.length === 0) return null;

  const expanded = expandOSTabs(tabs);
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
      attributes: [stringAttribute("value", tab.label)],
      children: tab.content,
    })),
  };

  return { node, pre, endIndex, after };
}

// Convert every `<div class="tabs">` block in a sibling list, recursing into child lists first.
function transformList(nodes: MdastNode[]): MdastNode[] {
  for (const node of nodes) {
    if (node.children) node.children = transformList(node.children);
  }

  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node) && TABS_OPEN.test(node.value)) {
      const built = buildTabs(nodes, i);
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
    if (tree.children) tree.children = transformList(tree.children);
  };
}
