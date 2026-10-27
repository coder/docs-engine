import { isCodeTitle } from "@coder/docs-config/client";
import { TitleText } from "@coder/docs-ui";
import type { LoaderPlugin } from "fumadocs-core/source";

/**
 * A loader plugin that renders a code title (`` `coder oauth2-provider dcr
 * disable` ``; see `isCodeTitle` in `@coder/docs-config`) as `<code>` wherever
 * the page tree names a page or a folder, and lets a page's tree label differ
 * from its own title when the sync wrote a `nav_title`.
 *
 * The sidebar, breadcrumbs, and the prev/next footer all read one page tree
 * (`useTreeContext`/`useFooterItems` in fumadocs-ui), so one plugin covers all
 * three; the page's own H1 is a separate render path (`TitleText` in
 * `DocsArticle`).
 *
 * `nav_title` exists for the CLI reference hierarchy: a leaf page's title is
 * its full command (`` `coder oauth2-provider dcr disable` ``, needed for the
 * H1 and the `<title>` tag) but its tree label is only the leaf's own name
 * (`` `disable` ``, the manifest node's title). The sync only ever writes
 * `nav_title` when the manifest title is itself a code title, so this never
 * changes the tree label of an ordinary page whose manifest and page titles
 * already differ in wording (refer to `syncDocSource`'s docstring).
 *
 * A folder's label already comes from its own `meta.json` title (see
 * `buildMeta` in `@coder/docs-transforms`), independent of any page.
 *
 * A page or folder whose title is neither a code title nor overridden by
 * `nav_title` is left exactly as the default builder set it (a plain
 * string), so every page outside the CLI reference hierarchy keeps its tree
 * label untouched.
 *
 * Register it beside `stateBadgesPlugin` on every `loader()` the app builds,
 * or a code title renders as literal backticks instead of `<code>`.
 */
export function navTitlePlugin(): LoaderPlugin {
  return {
    name: "coder:nav-title",
    transformPageTree: {
      file(node, filePath) {
        if (!filePath) return node;
        const file = this.storage.read(filePath);
        if (file?.format !== "page") return node;
        const data = file.data as { title?: unknown; nav_title?: unknown };
        if (typeof data.nav_title === "string") {
          node.name = <TitleText title={data.nav_title} />;
        } else if (typeof data.title === "string" && isCodeTitle(data.title)) {
          node.name = <TitleText title={data.title} />;
        }
        return node;
      },
      folder(node, _folderPath, metaPath) {
        if (!metaPath) return node;
        const meta = this.storage.read(metaPath);
        if (meta?.format !== "meta") return node;
        const title = (meta.data as { title?: unknown }).title;
        if (typeof title === "string" && isCodeTitle(title)) {
          node.name = <TitleText title={title} />;
        }
        return node;
      },
    },
  };
}
