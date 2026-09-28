// Render ✅/✔️/✔ as the Lucide `check` icon and ❌/✖️ as the Lucide `x` icon at
// render time. The corpus itself keeps the emoji: this plugin runs in the
// rehype stage, after fumadocs-mdx has already taken the Markdown-twin
// snapshot in the remark stage (see `processed-markdown.ts`), so `.md`
// routes and `llms.txt` are unaffected.

export type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
  [key: string]: unknown;
};

const SKIP_TAGS = new Set(["pre", "code", "kbd", "script"]);
const CELL_TAGS = new Set(["td", "th"]);

type IconKind = "check" | "x";

// A trailing U+FE0F (VS16) is optional on all four and stripped either way,
// since the split below never copies it into the surrounding text.
const EMOJI_SOURCE = "\\u2705\\ufe0f?|\\u274c\\ufe0f?|\\u2714\\ufe0f?|\\u2716\\ufe0f?";

function kindOf(match: string): IconKind {
  return match.startsWith("✅") || match.startsWith("✔") ? "check" : "x";
}

function iconPaths(kind: IconKind): HastNode[] {
  if (kind === "check") {
    return [
      { type: "element", tagName: "path", properties: { d: "M20 6 9 17l-5-5" }, children: [] },
    ];
  }
  return [
    { type: "element", tagName: "path", properties: { d: "M18 6 6 18" }, children: [] },
    { type: "element", tagName: "path", properties: { d: "m6 6 12 12" }, children: [] },
  ];
}

// `td`/`th` ancestry hears "Yes"/"No"; elsewhere ("Check mark"/"Cross mark").
function labelFor(kind: IconKind, inCell: boolean): string {
  if (kind === "check") return inCell ? "Yes" : "Check mark";
  return inCell ? "No" : "Cross mark";
}

function buildIcon(kind: IconKind, inCell: boolean): HastNode[] {
  const svg: HastNode = {
    type: "element",
    tagName: "svg",
    properties: {
      viewBox: "0 0 24 24",
      width: "1.125em",
      height: "1.125em",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      className: [kind === "check" ? "docs-emoji-check" : "docs-emoji-x"],
      style: "vertical-align: -0.2em",
    },
    children: iconPaths(kind),
  };
  const span: HastNode = {
    type: "element",
    tagName: "span",
    properties: { className: ["docs-visually-hidden"] },
    children: [{ type: "text", value: labelFor(kind, inCell) }],
  };
  return [svg, span];
}

// Splits a text node's value on every emoji match, returning the replacement
// node list, or null when nothing in it matched (the caller keeps the
// original node in that case).
function transformTextValue(text: string, inCell: boolean): HastNode[] | null {
  const regex = new RegExp(EMOJI_SOURCE, "g");
  const out: HastNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(text);
  if (match === null) return null;
  while (match !== null) {
    if (match.index > lastIndex) {
      out.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    out.push(...buildIcon(kindOf(match[0]), inCell));
    lastIndex = match.index + match[0].length;
    match = regex.exec(text);
  }
  if (lastIndex < text.length) {
    out.push({ type: "text", value: text.slice(lastIndex) });
  }
  return out;
}

function isSkipped(node: HastNode): boolean {
  return node.type === "element" && typeof node.tagName === "string" && SKIP_TAGS.has(node.tagName);
}

function walk(node: HastNode, inCell: boolean): void {
  if (!Array.isArray(node.children)) return;
  const next: HastNode[] = [];
  for (const child of node.children) {
    if (isSkipped(child)) {
      next.push(child);
      continue;
    }
    if (child.type === "text") {
      const replacement =
        typeof child.value === "string" ? transformTextValue(child.value, inCell) : null;
      next.push(...(replacement ?? [child]));
      continue;
    }
    if (Array.isArray(child.children)) {
      const childInCell =
        inCell || (typeof child.tagName === "string" && CELL_TAGS.has(child.tagName));
      walk(child, childInCell);
    }
    next.push(child);
  }
  node.children = next;
}

export function rehypeEmojiIcons() {
  return (tree: HastNode): void => {
    walk(tree, false);
  };
}
