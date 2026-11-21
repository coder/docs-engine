import type { DocsPageData } from "./types.js";

/** The `editOnGithub` prop of Fumadocs' `DocsPage`, with the ref always set. */
export interface EditOnGithub {
  owner: string;
  repo: string;
  sha: string;
  path: string;
}

const BLOB_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/(.+)$/;

/** A release tag (`v2.37.0`), the ref shape `apps/docs/lib/versions.ts` pins every non-development version to. */
const RELEASE_TAG = /^v\d+(?:\.\d+)*$/;

/** A full commit sha, the ref the code-server docs are pinned to. */
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** The development branch a release tag's or commit's "Edit on GitHub" link is repointed at; see `editOnGithubFrom`. */
const DEVELOPMENT_BRANCH = "main";

/**
 * Split a page's synced `source_url` into the parts Fumadocs' "Edit on
 * GitHub" link takes. The ref is whatever sits between `blob/` and the
 * recorded `source_path`, so a ref with slashes (`release/2.36`) stays whole.
 * `sha` is always set: Fumadocs interpolates it as is, so omitting it would
 * link to `/blob/undefined/`. Returns `undefined`, and the page gets no link,
 * when either key is missing or the URL is not that file's GitHub blob URL.
 *
 * GitHub disables editing on a tag or a commit: the pencil opens a read-only
 * blob. A release tag or a full commit sha is repointed at
 * `DEVELOPMENT_BRANCH` so the link stays editable, matching its label; a docs
 * fix has to land there regardless of the version being read. Branch refs
 * (`main`, `release/*`) already point at an editable branch and pass through
 * unchanged.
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
  const ref = rest.slice(0, -suffix.length);
  if (!ref) return undefined;
  const sha = RELEASE_TAG.test(ref) || COMMIT_SHA.test(ref) ? DEVELOPMENT_BRANCH : ref;
  return { owner, repo, sha, path: source_path };
}
