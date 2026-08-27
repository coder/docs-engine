/**
 * Versions/content providers for the Coder docs engine: implementations of
 * `@coder/docs-config`'s `VersionsProvider` that load one version's `DocSource`
 * from a local tree (bundled) or a git clone (branches and tags), plus the
 * shared tree reader and manifest parser they are built on.
 */
export { parseManifest } from "./manifest";
export { type ReadDocTreeOptions, readDocTree } from "./read-tree";
export { type LocalTreeProviderOptions, createLocalTreeProvider } from "./local-tree";
export { type GitRefsProviderOptions, createGitRefsProvider } from "./git-refs";
export { DocSyncError, syncDocSource } from "./sync";
export type { SyncDocSourceOptions, SyncIssues, SyncResult } from "./sync";
