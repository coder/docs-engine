import { type ManifestReader, createManifestReader } from "@coder/docs-manifest";
import { createClient } from "@vercel/global-config";

let reader: ManifestReader | undefined;
let override: ManifestReader | undefined;

/**
 * One reader per isolate, created on first use so `next build` (which
 * evaluates this module without the store's connection string) does not fail.
 */
export function getManifestReader(): ManifestReader {
  if (override) return override;
  if (!reader) {
    const connection = process.env.DOCS_VERSIONS_GLOBAL_CONFIG;
    if (!connection) throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG is not set");
    const client = createClient(connection);
    reader = createManifestReader({
      getAll: () => client.getAll<Record<string, unknown>>(),
      ttlMs: 60_000,
      onInvalidItem: (key, error) => {
        console.error(
          `docs-router: malformed manifest item ${key}; serving its last good value, if any`,
          error,
        );
      },
      onError: (error) => {
        console.error("docs-router: manifest refresh failed, serving the last good copy", error);
      },
    });
  }
  return reader;
}

/** Test seam: replace the reader (pass `undefined` to restore the real one). */
export function setManifestReaderForTests(replacement: ManifestReader | undefined): void {
  override = replacement;
}
