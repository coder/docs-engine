import { type MetaData, type VirtualFile, loader } from "fumadocs-core/source";
import type { ReactNode } from "react";
import { DocsShell } from "../src/shell.js";
import type { DocsPageData, DocsSource } from "../src/types.js";
import { renderToFragment } from "./dom.js";

// Spelled out rather than aliased: `loader()` infers the page data from it,
// and through an alias the inference falls back to the bare `PageData`.
type DocsFiles = VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[];

const body = () => <p>page content</p>;

/** A page file as `fumadocs-mdx` hands it to `loader()`; the title defaults to the path. */
export function pageFile(path: string, data: Partial<DocsPageData> = {}): DocsFiles[number] {
  return { type: "page", path, data: { title: path, body, toc: [], ...data } };
}

/** A real Fumadocs loader over the given files, typed as the building blocks take it. */
export function docsSource(
  files: VirtualFile<{ pageData: DocsPageData; metaData: MetaData }>[] = [],
  baseUrl = "/",
): DocsSource {
  return loader({ baseUrl, source: { files } });
}

// `DocsPage` reads the layout contexts `DocsShell` provides, so a page renders inside it.
export function renderInShell(
  node: ReactNode,
  source: DocsSource = docsSource(),
): DocumentFragment {
  return renderToFragment(<DocsShell source={source}>{node}</DocsShell>);
}
