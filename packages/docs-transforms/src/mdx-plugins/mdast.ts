// Shared mdast node shape and type guards for the remark plugins here.

export type MdastNode = {
  type: string;
  value?: string;
  depth?: number;
  children?: MdastNode[];
  position?: {
    start?: { line?: number; column?: number; offset?: number };
    end?: { line?: number; column?: number; offset?: number };
  };
  [key: string]: unknown;
};

/** Drops the source positions of a subtree, for nodes whose offsets belong to another source. */
export function stripPositions(node: MdastNode): void {
  delete node.position;
  for (const child of node.children ?? []) stripPositions(child);
}

/** The positioned nodes a list holds, looking through those without a position. */
export function positionedNodes(nodes: MdastNode[]): MdastNode[] {
  return nodes.flatMap((node) =>
    node.position?.start?.offset === undefined ? positionedNodes(node.children ?? []) : [node],
  );
}

/** The text of a node's inline content, with inline code kept and other markup dropped. */
export function flattenText(node: MdastNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value ?? "";
  if (node.children) return node.children.map(flattenText).join("");
  return "";
}

export function isHtml(node: MdastNode | undefined): node is MdastNode & { value: string } {
  return !!node && node.type === "html" && typeof node.value === "string";
}
