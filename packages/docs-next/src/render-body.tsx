import type { ReactNode } from "react";
import type { DocsSource, RenderBody } from "./types.js";
import { normalizeBasePath } from "./version-routing.js";

/** The page body after an optional `renderBody` hook has had its say, and whether the page goes full width. */
export async function resolveBody(
  renderBody: RenderBody | undefined,
  source: DocsSource,
  versionId: string | undefined,
  slugs: string[],
  assetBasePath: string | undefined,
  markdown: ReactNode,
): Promise<{ body: ReactNode; full?: boolean }> {
  const custom = await renderBody?.({
    versionId,
    slugs,
    hrefFor: (route) => {
      const url = source.getPage(route.split("/"))?.url;
      if (url === undefined) return undefined;
      return `${normalizeBasePath(assetBasePath)}${url.endsWith("/") ? url : `${url}/`}`;
    },
  });
  if (!custom) return { body: markdown };
  return {
    body: (
      <>
        {custom.replace ?? markdown}
        {custom.after}
      </>
    ),
    full: custom.full,
  };
}
