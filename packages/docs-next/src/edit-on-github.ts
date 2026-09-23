import type { DocsPageData } from "./types.js";

/** The `editOnGithub` prop of Fumadocs' `DocsPage`, with the ref always set. */
export interface EditOnGithub {
  owner: string;
  repo: string;
  sha: string;
  path: string;
}

const BLOB_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/(.+)$/;

/**
 * Split a page's synced `source_url` into the parts Fumadocs' "Edit on
 * GitHub" link takes. The ref is whatever sits between `blob/` and the
 * recorded `source_path`, so a ref with slashes (`release/2.36`) stays whole.
 * `sha` is always set: Fumadocs interpolates it as is, so omitting it would
 * link to `/blob/undefined/`. Returns `undefined`, and the page gets no link,
 * when either key is missing or the URL is not that file's GitHub blob URL.
 */
export function editOnGithubFrom({
  source_url,
  source_path,
}: Pick<DocsPageData, "source_url" | "source_path">): EditOnGithub | undefined {
  if (!source_url || !source_path) return undefined;
  const match = BLOB_URL.exec(source_url);
  const [, owner, repo, rest] = match ?? [];
  const suffix = `/${source_path}`;
  if (!owner || !repo || !rest?.endsWith(suffix)) return undefined;
  const sha = rest.slice(0, -suffix.length);
  if (!sha) return undefined;
  return { owner, repo, sha, path: source_path };
}
