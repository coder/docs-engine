import { StateBadges } from "@coder/docs-ui";
import type { ContentStorage, LoaderPlugin } from "fumadocs-core/source";
import type { ReactNode } from "react";

/** The `state` list the sync wrote into a page's frontmatter, or none. */
function pageStates(storage: ContentStorage, path: string | undefined): string[] {
  if (!path) return [];
  const file = storage.read(path);
  if (file?.format !== "page") return [];
  const state = (file.data as { state?: unknown }).state;
  if (!Array.isArray(state)) return [];
  return state.filter((s): s is string => typeof s === "string");
}

function withPills(name: ReactNode, states: string[]): ReactNode {
  return (
    <>
      {name}
      <StateBadges states={states} />
    </>
  );
}

/**
 * A loader plugin that appends a page's manifest state pills (Premium, Beta,
 * ...) to its sidebar item, the way fumadocs' own `statusBadgesPlugin` appends
 * a `status` badge, reading the `state` list the sync wrote into the page's
 * frontmatter instead. A section with an index page gets that page's pills on
 * its folder name too. Register it on every `loader()` the app builds, or the
 * sidebar of that version shows no pills.
 */
export function stateBadgesPlugin(): LoaderPlugin {
  return {
    name: "coder:state-badges",
    transformPageTree: {
      file(node, filePath) {
        const states = pageStates(this.storage, filePath);
        if (states.length > 0) node.name = withPills(node.name, states);
        return node;
      },
      folder(node) {
        // A folder named after its index page's item already carries its pills.
        if (!node.index || node.name === node.index.name) return node;
        const states = pageStates(this.storage, node.index.$ref);
        if (states.length > 0) node.name = withPills(node.name, states);
        return node;
      },
    },
  };
}
