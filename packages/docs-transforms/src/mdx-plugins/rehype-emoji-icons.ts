// Render ✅/✔️/✔ as Phosphor's `Check` icon and ❌/✖️ as Phosphor's `X` icon at
// render time. The corpus itself keeps the emoji: this plugin runs in the
// rehype stage, after fumadocs-mdx has already taken the Markdown-twin
// snapshot in the remark stage (see `processed-markdown.ts`), so `.md`
// routes and `llms.txt` are unaffected.
//
// The icons are static <svg> nodes, not an MDX component: a heading's children
// are copied into the module-level `toc` export, where no MDX components are in
// scope, so a component there would throw on load. The glyphs are Phosphor's
// bold weight, the same set @coder/docs-ui draws through `@phosphor-icons/react/ssr`;
// `rehype-emoji-icons.test.ts` renders that entry and pins these paths to it.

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

/** Phosphor's bold `Check` and `X` paths, on its 256-unit grid. */
export const ICON_PATHS: Record<IconKind, string> = {
  check:
    "M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z",
  x: "M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z",
};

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
      viewBox: "0 0 256 256",
      width: "1.125em",
      height: "1.125em",
      fill: "currentColor",
      "aria-hidden": "true",
      className: [kind === "check" ? "docs-emoji-check" : "docs-emoji-x"],
      style: "vertical-align: -0.2em",
    },
    children: [
      { type: "element", tagName: "path", properties: { d: ICON_PATHS[kind] }, children: [] },
    ],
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
      for (const replaced of replacement ?? [child]) next.push(replaced);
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
