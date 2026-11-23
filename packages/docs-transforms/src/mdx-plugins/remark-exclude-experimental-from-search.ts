import { type MdastNode, positionedNodes } from "./mdast.js";

// Fumadocs' remarkStructure takes `data.structuredData` as the search records
// of a node in place of the node, so an empty list leaves it out of the index.
// A parent's record is kept clean by the search edits of the gate itself.
export function remarkExcludeExperimentalFromSearch() {
  return (tree: MdastNode): void => {
    const visit = (node: MdastNode): void => {
      if (node.type === "mdxJsxFlowElement" && node.name === "Experimental") {
        for (const child of positionedNodes(node.children ?? [])) {
          child.data = { ...(child.data as object | undefined), structuredData: { contents: [] } };
        }
        return;
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}
