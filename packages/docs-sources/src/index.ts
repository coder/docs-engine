/**
 * Versions/content providers for the Coder docs engine: implementations of
 * `@coder/docs-config`'s `VersionsProvider` that load one version's `DocSource`
 * from a local tree (bundled) or a git clone (branches and tags), plus the
 * shared tree reader they are built on.
 */
// Re-exported for backward compatibility: manifest validation moved to @coder/docs-config.
export { parseManifest } from "@coder/docs-config";
export {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  type ReadDocTreeOptions,
  readDocTree,
} from "./read-tree.js";
export { type LocalTreeProviderOptions, createLocalTreeProvider } from "./local-tree.js";
export {
  type GitRefsContentProviderOptions,
  type GitRefsProviderOptions,
  createGitRefsProvider,
  createGitRefsProviderFromContent,
  redactRepoUrl,
} from "./git-refs.js";
export {
  type ReadGitFileHistoryOptions,
  readGitFileHistory,
  readGitLastModified,
} from "./last-modified.js";
export { readContainedFile } from "./contained-file.js";
export { SWAGGER_PATH, readApiDocument } from "./api-document.js";
