import type { LoaderPlugin } from "fumadocs-core/source";
import { DeprecatedMarker } from "./openapi/deprecated-marker.js";

/**
 * A loader plugin that adds a visible "Deprecated" label after a deprecated
 * operation's sidebar item, which fumadocs-openapi only strikes through.
 * The library's own plugin runs first (`enforce: "pre"`), so the label follows
 * its method badge whatever order the two are registered in.
 *
 * Register it on every `loader()` that has `openapiPlugin()`.
 */
export function openapiDeprecatedPlugin(): LoaderPlugin {
  return {
    name: "coder:openapi-deprecated",
    transformPageTree: {
      file(node, filePath) {
        if (!filePath) return node;
        const file = this.storage.read(filePath);
        if (file?.format !== "page") return node;
        const openapi = (file.data as { _openapi?: unknown })._openapi;
        if (typeof openapi !== "object" || openapi === null) return node;
        if ((openapi as { deprecated?: unknown }).deprecated !== true) return node;
        node.name = (
          <>
            {node.name} <DeprecatedMarker />
          </>
        );
        return node;
      },
    },
  };
}
