import {
  type DocSource,
  type DocVersion,
  type VersionsProvider,
  resolveVersionPipeline,
} from "@coder/docs-config";
import path from "node:path";
import { readApiDocument } from "./api-document.js";
import { readGitFileHistory } from "./last-modified.js";
import { DEFAULT_MAX_FILE_BYTES, type ReadDocTreeOptions, readDocTree } from "./read-tree.js";

export interface LocalTreeProviderOptions extends Omit<ReadDocTreeOptions, "manifestMode"> {
  /** Absolute path to the version's docs root (the folder holding `manifest.json`). */
  docsRoot: string;
  /**
   * The single version this tree represents. A bundled build (offline export or
   * in-product docs) ships exactly one version, so `ref` is informational. Its
   * pipeline (`resolveVersionPipeline`) picks the manifest mode, independently
   * of whatever `strict` value a caller passes to `syncDocSource`.
   */
  version: DocVersion;
  /** Path, relative to the directory holding `docsRoot`, of a JSON API document to read onto the source as `apiDocument`. */
  apiDocument?: string;
}

/**
 * A `VersionsProvider` over a single docs tree already on disk: the bundled
 * case (offline export and in-product docs), where the build ships one local
 * version and never touches git or the network. Every load returns that tree,
 * so `loadVersion` ignores which version it is handed.
 */
export function createLocalTreeProvider(options: LocalTreeProviderOptions): VersionsProvider {
  const { docsRoot, version, apiDocument: apiDocumentPath, ...readOptions } = options;
  return {
    listVersions: async (): Promise<DocVersion[]> => [version],
    loadVersion: async (): Promise<DocSource> => {
      const source = await readDocTree(docsRoot, {
        ...readOptions,
        manifestMode: resolveVersionPipeline(version).manifest,
      });
      if (apiDocumentPath === undefined) return source;
      const checkout = path.dirname(path.resolve(docsRoot));
      const maxBytes = readOptions.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
      const apiDocument = await readApiDocument(checkout, apiDocumentPath, maxBytes);
      if (apiDocument === undefined) return source;
      const apiDocumentHistory = readOptions.lastModified
        ? await readGitFileHistory(checkout, apiDocumentPath, { maxBytes })
        : undefined;
      return { ...source, apiDocument, ...(apiDocumentHistory ? { apiDocumentHistory } : {}) };
    },
  };
}
