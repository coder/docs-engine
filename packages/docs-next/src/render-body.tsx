import type { TableOfContents } from "fumadocs-core/toc";
import type { ReactNode } from "react";
import type { DocsSource, RenderBody } from "./types.js";
import { normalizeBasePath, pageHref } from "./version-routing.js";

/** The page body after an optional `renderBody` hook has had its say, with the page data it changes. */
export async function resolveBody<Data extends { toc: TableOfContents; full?: boolean }>(
  renderBody: RenderBody | undefined,
  source: DocsSource,
  versionId: string | undefined,
  slugs: string[],
  assetBasePath: string | undefined,
  markdown: ReactNode,
  data: Data,
  trailingSlash?: boolean,
): Promise<{ body: ReactNode; data: Data }> {
  const custom = await renderBody?.({
    versionId,
    slugs,
    hrefFor: (route) => {
      const url = source.getPage(route.split("/"))?.url;
      return url === undefined
        ? undefined
        : pageHref(normalizeBasePath(assetBasePath), url, trailingSlash);
    },
  });
  if (!custom) return { body: markdown, data };
  return {
    body: (
      <>
        {custom.replace ?? markdown}
        {custom.after}
      </>
    ),
    data: {
      ...data,
      ...(custom.full ? { full: true } : {}),
      ...(custom.toc ? { toc: [...data.toc, ...custom.toc] } : {}),
    },
  };
}
