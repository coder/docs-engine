import { type MdastNode, stripPositions } from "./mdast.js";

// Fumadocs' remarkStructure builds search records from the authored source of
// each positioned node, so a node without a position is never indexed.
export function remarkExcludeExperimentalFromSearch() {
  return (tree: MdastNode): void => {
    const visit = (node: MdastNode): void => {
      if (node.type === "mdxJsxFlowElement" && node.name === "Experimental") {
        for (const child of node.children ?? []) stripPositions(child);
        return;
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}
