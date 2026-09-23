import { StateBadges } from "@coder/docs-ui";
import type { LoaderPlugin } from "fumadocs-core/source";

/**
 * A loader plugin that appends a page's manifest state pills (Premium, Beta,
 * ...) to its sidebar item, the way fumadocs' own `statusBadgesPlugin` appends
 * a `status` badge, reading the `state` list the sync wrote into the page's
 * frontmatter instead. Register it on every `loader()` the app builds, or the
 * sidebar of that version shows no pills.
 */
export function stateBadgesPlugin(): LoaderPlugin {
  return {
    name: "coder:state-badges",
    transformPageTree: {
      file(node, filePath) {
        if (!filePath) return node;
        const file = this.storage.read(filePath);
        if (file?.format !== "page") return node;
        const state = (file.data as { state?: unknown }).state;
        if (!Array.isArray(state) || state.length === 0) return node;
        node.name = (
          <>
            {node.name}
            <StateBadges states={state.filter((s) => typeof s === "string")} variant="sidebar" />
          </>
        );
        return node;
      },
    },
  };
}
